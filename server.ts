import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import pdf from 'pdf-parse';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use(cors());

// Serve static files from the React app
app.use(express.static(path.join(__dirname, 'dist')));

const port = process.env.PORT || 5000;
const jwtSecret = process.env.JWT_SECRET || 'your-secret-key';

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || 'localhost',
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || 'root',
  database: process.env.MYSQL_DATABASE || 'veb',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

const storage = multer.memoryStorage();
const upload = multer({ storage });

const getBearerToken = (req: express.Request) => {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.split(' ')[1];
  }
  return null;
};

// --- AUTH ROUTES ---

// In-memory OTP store (for production, use Redis or a DB table)
const otpStore = new Map<string, { otp: string, expires: number }>();

app.post('/api/auth/send-otp', async (req, res) => {
  const { email } = req.body;
  console.log('OTP Request for:', email);
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  otpStore.set(email, { otp, expires: Date.now() + 10 * 60 * 1000 }); // 10 mins

  try {
    console.log('Attempting to send mail via:', process.env.SMTP_USER);
    const info = await transporter.sendMail({
      from: process.env.SMTP_USER,
      to: email,
      subject: 'Verification OTP - Vignan Exam Browser',
      text: `Your OTP for verification is: ${otp}. It expires in 10 minutes.`
    });
    console.log('Mail sent successfully:', info.messageId);
    res.json({ status: 'ok', message: 'OTP sent.' });
  } catch (err: any) {
    console.error('Email detailed error:', err);
    res.status(500).json({ error: 'Failed to send email: ' + err.message });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  const { email, otp } = req.body;
  const stored = otpStore.get(email);

  if (!stored || stored.otp !== otp || Date.now() > stored.expires) {
    return res.status(400).json({ error: 'Invalid or expired OTP.' });
  }

  // Mark as verified in session or return a success flag
  res.json({ status: 'ok', verified: true });
});

app.post('/api/auth/login', async (req, res) => {
  const { identifier, password } = req.body;
  try {
    // Check Students
    let [rows]: any = await pool.query('SELECT * FROM students WHERE roll_number = ? OR email = ?', [identifier, identifier]);
    if (rows.length > 0) {
      const user = rows[0];
      if (user.password === password) {
        const token = jwt.sign({ sub: user.roll_number, role: 'STUDENT' }, jwtSecret);
        return res.json({ token, profile: { ...user, role: 'STUDENT', uid: user.roll_number, displayName: user.full_name } });
      }
    }

    // Check Admins
    [rows] = await pool.query('SELECT * FROM admins WHERE email = ?', [identifier]);
    if (rows.length > 0) {
      const user = rows[0];
      if (user.password === password) {
        const token = jwt.sign({ sub: user.email, role: 'ADMIN' }, jwtSecret);
        return res.json({ token, profile: { ...user, role: 'ADMIN', uid: user.email, displayName: user.admin_name } });
      }
    }

    res.status(401).json({ error: 'Invalid credentials.' });
  } catch (err: any) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error: ' + err.message });
  }
});

app.post('/api/auth/register', async (req, res) => {
  const { roll_number, full_name, email, phone, course, branch, year_of_study, section, password, profile_photo } = req.body;
  
  try {
    await pool.query(
      'INSERT INTO students (roll_number, full_name, email, phone, course, branch, year_of_study, section, password, profile_photo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [roll_number, full_name, email, phone, course, branch, year_of_study, section, password, profile_photo]
    );
    res.json({ status: 'ok' });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// --- EXAM ROUTES (Admin/Faculty) ---

app.post('/api/admin/exams', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });

  try {
    const payload = jwt.verify(token, jwtSecret) as { sub: string; role: string };
    
    // Attempt to find creator ID from admins table
    let creatorId = 1;
    const [admins]: any = await pool.query("SELECT admin_id FROM admins WHERE email = ?", [payload.sub]);
    if (admins.length > 0) {
      creatorId = admins[0].admin_id;
    }

    const { title, startTime, endTime, questions, marks } = req.body;
    
    let totalMarks = 0;
    (questions || []).forEach((q: any) => {
      totalMarks += q.type === 'coding' ? (marks?.coding || 10) : (marks?.aptitude || 1);
    });

    const startDate = startTime.split('T')[0];
    const startTimeOnly = startTime.split('T')[1].substring(0, 5);
    const endTimeOnly = endTime.split('T')[1].substring(0, 5);

    const [examResult] = await pool.query(
      "INSERT INTO exams (exam_title, total_marks, duration_minutes, exam_date, start_time, end_time, created_by, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')",
      [title || "Untitled Exam", totalMarks, 60, startDate, startTimeOnly, endTimeOnly, creatorId, 'ACTIVE']
    );
    const examId = (examResult as any).insertId;

    for (const q of (questions || [])) {
      const points = q.type === 'coding' ? (marks?.coding || 10) : (marks?.aptitude || 1);
      let optionA = null, optionB = null, optionC = null, optionD = null;
      if (q.type === 'aptitude' || q.type === 'mcq') {
        if (q.options) {
          optionA = q.options[0] || null;
          optionB = q.options[1] || null;
          optionC = q.options[2] || null;
          optionD = q.options[3] || null;
        }
      }

      const [qResult] = await pool.query(
        "INSERT INTO questions (exam_id, question_type, question_text, option_a, option_b, option_c, option_d, correct_answer, marks, sample_input, sample_output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [examId, q.type === 'coding' ? 'CODING' : 'APTITUDE', q.question || "Untitled Question", optionA, optionB, optionC, optionD, q.answer || "A", points, q.type === 'coding' && q.testCases ? q.testCases[0]?.input : null, q.type === 'coding' && q.testCases ? q.testCases[0]?.output : null]
      );
      const questionId = (qResult as any).insertId;

      if (q.type === 'coding' && q.testCases) {
        for (const tc of q.testCases) {
          await pool.query("INSERT INTO coding_testcases (question_id, input_data, expected_output) VALUES (?, ?, ?)", [questionId, tc.input, tc.output]);
        }
      }
    }
    res.json({ status: 'ok', examId });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- PDF PARSING ---

app.post('/api/admin/parse-pdf', upload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No PDF uploaded." });
    console.log('Parsing PDF file:', req.file.originalname, 'size:', req.file.size);
    const data = await pdf(req.file.buffer);
    const text = data.text;
    console.log('PDF Text extracted length:', text.length);
    const questions: any[] = [];
    
    // Improved regex to handle common question numbering formats (1., 1), Question 1:, Q1., etc.)
    const parts = text.split(/(?=(?:Question|Q|Assessment|Module)?\s*\d+[\.\):]\s*)/i);
    console.log('Number of parts found:', parts.length);

    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.length < 10) continue;

      const isCoding = /coding\s*challenge|write\s*a\s*program|implement\s*a\s*function|test\s*case|return\s*the\s*result|programming\s*task/i.test(trimmed);

      if (isCoding) {
        const questionText = trimmed.replace(/^(?:Question|Q|Assessment|Module)?\s*\d+[\.\):]\s*/i, "").trim();
        const testCases: any[] = [];
        // Extract input/output from text like "Input: abc Output: def"
        const testCaseRegex = /Input:\s*(.+?)\s*Output:\s*(.+?)(?=\n|$|Input:|\s*Q\d+)/gi;
        let tcMatch;
        while ((tcMatch = testCaseRegex.exec(trimmed)) !== null) {
          testCases.push({ input: tcMatch[1].trim(), output: tcMatch[2].trim(), hidden: false });
        }
        questions.push({ 
          id: Math.random().toString(36).substr(2, 9), 
          type: "coding", 
          question: questionText, 
          testCases: testCases.length > 0 ? testCases : [{ input: "", output: "", hidden: false }] 
        });
        continue;
      }

      // Handle Aptitude/MCQ
      const qTextSplit = trimmed.split(/\s[A-D][\.\)]|\s[1-4][\.\)]/);
      const questionTextRaw = qTextSplit[0].replace(/^(?:Question|Q|Assessment|Module)?\s*\d+[\.\):]\s*/i, "").trim();
      
      const options: string[] = [];
      const optionRegex = /(?:^|\s)([A-D1-4][\.\)])\s*(.+?)(?=\s*[A-D1-4][\.\)]|(?:Question|Q|Assessment|Module)?\s*\d+[\.\):]|$)/gsi;
      let optMatch;
      while ((optMatch = optionRegex.exec(trimmed)) !== null) {
        options.push(optMatch[2].trim());
      }

      const ansMatch = trimmed.match(/(?:Answer|Ans|Correct(?:\s+Option)?|Correct\s*Choice):\s*([A-D1-4])/i);
      let answer = ansMatch ? ansMatch[1].toUpperCase() : "A";
      if (answer === "1") answer = "A";
      if (answer === "2") answer = "B";
      if (answer === "3") answer = "C";
      if (answer === "4") answer = "D";

      questions.push({ 
        id: Math.random().toString(36).substr(2, 9), 
        type: "aptitude", 
        question: questionTextRaw || trimmed.substring(0, 100), 
        options: options.length >= 4 ? options.slice(0, 4) : [...options, "Option B", "Option C", "Option D"].slice(0, 4), 
        answer 
      });
    }
    console.log('Successfully extracted', questions.length, 'questions');
    res.json({ status: "ok", questions });
  } catch (err: any) {
    console.error('PDF Parse Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// --- DASHBOARD DATA ---

app.get('/api/admin/exams/all', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const [exams]: any = await pool.query("SELECT * FROM exams ORDER BY exam_id DESC");
    // Format dates and times for the frontend
    const formattedExams = exams.map((e: any) => ({
      ...e,
      start_time: e.exam_date && e.start_time ? `${e.exam_date.toISOString().split('T')[0]}T${e.start_time}` : new Date().toISOString(),
      end_time: e.exam_date && e.end_time ? `${e.exam_date.toISOString().split('T')[0]}T${e.end_time}` : new Date().toISOString()
    }));
    res.json({ exams: formattedExams });
  } catch (err: any) {
    console.error('Fetch exams error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/student/exams', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const payload = jwt.verify(token, jwtSecret) as { sub: string };
    const [exams]: any = await pool.query("SELECT * FROM exams ORDER BY exam_id DESC");
    
    // Ensure all fields are exactly as the frontend expects
    const processedExams = exams.map((e: any) => ({
      ...e,
      title: e.exam_title, // Map database exam_title to title
      exam_id: e.exam_id,
      start_time: e.start_time,
      end_time: e.end_time,
      exam_date: e.exam_date
    }));
    
    res.json({ exams: processedExams });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const payload = jwt.verify(token, jwtSecret) as { sub: string };
    
    // Check Students
    let [rows]: any = await pool.query('SELECT * FROM students WHERE roll_number = ? OR email = ?', [payload.sub, payload.sub]);
    if (rows.length > 0) {
      return res.json({ profile: { ...rows[0], role: 'STUDENT', uid: rows[0].roll_number, displayName: rows[0].full_name } });
    }

    // Check Faculty/Admins
    [rows] = await pool.query('SELECT * FROM faculty WHERE faculty_id = ? OR email = ?', [payload.sub, payload.sub]);
    if (rows.length > 0) {
      return res.json({ profile: { ...rows[0], role: rows[0].role || 'FACULTY', uid: rows[0].faculty_id, displayName: rows[0].full_name } });
    }

    res.status(404).json({ error: 'User not found.' });
  } catch (err: any) {
    res.status(401).json({ error: 'Invalid token.' });
  }
});

// --- EXAM SUBMISSION ---

app.post('/api/student/submit-exam', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });

  try {
    const userPayload = jwt.verify(token, jwtSecret) as { sub: string };
    const { examId, aptitudeAnswers, coding, violations } = req.body;

    // 1. Get student identity
    const [students]: any = await pool.query("SELECT student_id FROM students WHERE roll_number = ? OR email = ?", [userPayload.sub, userPayload.sub]);
    if (students.length === 0) return res.status(404).json({ error: "Student not found" });
    const studentId = students[0].student_id;

    // 2. Clear previous submissions for this exam (prevent duplicates)
    await pool.query("DELETE FROM submissions WHERE student_id = ? AND exam_id = ?", [studentId, examId]);

    // 3. Batch insert aptitude answers
    let obtainedMarks = 0;
    const [questions]: any = await pool.query("SELECT question_id, correct_answer, marks FROM questions WHERE exam_id = ?", [examId]);
    
    for (const q of questions) {
      const studentAnswer = aptitudeAnswers[q.question_id];
      const isCorrect = studentAnswer === q.correct_answer;
      const marks = isCorrect ? q.marks : 0;
      obtainedMarks += marks;

      await pool.query(
        "INSERT INTO submissions (student_id, exam_id, question_id, question_type, selected_option, marks_obtained, submission_status) VALUES (?, ?, ?, 'APTITUDE', ?, ?, 'SUBMITTED')",
        [studentId, examId, q.question_id, studentAnswer || null, marks]
      );
    }

    // 4. Handle coding submission (simplified - assuming 1 coding problem per exam for now)
    if (coding && coding.problemTitle) {
      const [codingQuestions]: any = await pool.query("SELECT question_id, marks FROM questions WHERE exam_id = ? AND question_type = 'CODING' LIMIT 1", [examId]);
      if (codingQuestions.length > 0) {
        const cq = codingQuestions[0];
        // Auto-grade principle: if they submitted code, give some marks or wait for manual
        const codingMarks = coding.code ? cq.marks : 0; 
        obtainedMarks += codingMarks;

        await pool.query(
          "INSERT INTO submissions (student_id, exam_id, question_id, question_type, programming_language, code_submission, marks_obtained, submission_status) VALUES (?, ?, ?, 'CODING', ?, ?, ?, 'SUBMITTED')",
          [studentId, examId, cq.question_id, coding.language, coding.code, codingMarks]
        );
      }
    }

    // 5. Finalize results
    const totalMarksQuery: any = await pool.query("SELECT SUM(marks) as total FROM questions WHERE exam_id = ?", [examId]);
    const totalPossible = totalMarksQuery[0][0].total || 0;
    const percentage = totalPossible > 0 ? (obtainedMarks / totalPossible) * 100 : 0;
    const status = percentage >= 40 ? 'PASS' : 'FAIL';

    // Delete existing result if any
    await pool.query("DELETE FROM results WHERE student_id = ? AND exam_id = ?", [studentId, examId]);
    
    await pool.query(
      "INSERT INTO results (student_id, exam_id, total_marks, obtained_marks, percentage, result_status) VALUES (?, ?, ?, ?, ?, ?)",
      [studentId, examId, totalPossible, obtainedMarks, percentage, status]
    );

    res.json({ status: "success", obtainedMarks, totalPossible });
  } catch (err: any) {
    console.error('Submission error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/student/results', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });

  try {
    const userPayload = jwt.verify(token, jwtSecret) as { sub: string };
    const [students]: any = await pool.query("SELECT student_id FROM students WHERE roll_number = ? OR email = ?", [userPayload.sub, userPayload.sub]);
    if (students.length === 0) return res.status(404).json({ error: "Student not found" });
    const studentId = students[0].student_id;

    const [results]: any = await pool.query(`
      SELECT r.*, e.exam_title, e.subject_name, e.exam_date 
      FROM results r
      JOIN exams e ON r.exam_id = e.exam_id
      WHERE r.student_id = ?
      ORDER BY e.exam_date DESC
    `, [studentId]);

    res.json({ results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/student/exams/:examId/questions', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const { examId } = req.params;
    const [questions]: any = await pool.query(
      "SELECT question_id, question_type, question_text, option_a, option_b, option_c, option_d, marks, sample_input, sample_output FROM questions WHERE exam_id = ?", 
      [examId]
    );
    res.json({ questions });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/profile/update-photo', upload.single('photo'), async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const payload = jwt.verify(token, jwtSecret) as { sub: string };
    const photoBase64 = req.body.photo; // We expect base64 if no file, or multer file

    const finalPhoto = req.file ? `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}` : photoBase64;

    if (!finalPhoto) return res.status(400).json({ error: 'No photo provided.' });

    // Update in students
    await pool.query('UPDATE students SET profile_photo = ? WHERE roll_number = ?', [finalPhoto, payload.sub]);
    
    // Update in faculty
    await pool.query('UPDATE faculty SET profile_photo = ? WHERE faculty_id = ?', [finalPhoto, payload.sub]);

    res.json({ success: true, photo: finalPhoto });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/student/dashboard', async (req, res) => {
  const token = getBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const payload = jwt.verify(token, jwtSecret) as { sub: string };
    const [rows]: any = await pool.query('SELECT * FROM students WHERE roll_number = ?', [payload.sub]);
    if (rows.length === 0) return res.status(404).json({ error: 'Student not found.' });
    
    // Fetch exams, results etc.
    const [exams]: any = await pool.query('SELECT * FROM exams WHERE status = "ACTIVE"');
    const [results]: any = await pool.query('SELECT r.*, e.exam_title FROM results r JOIN exams e ON r.exam_id = e.exam_id WHERE r.student_roll = ?', [payload.sub]);

    res.json({ profile: rows[0], exams, results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Handling React routing, return all requests to React app
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});


