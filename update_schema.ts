import mysql from 'mysql2/promise';

async function updateSchema() {
  const connection = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: 'root',
    database: 'veb'
  });

  try {
    await connection.query("ALTER TABLE students ADD COLUMN profile_photo LONGTEXT;");
    console.log("Successfully added profile_photo column to students table.");
  } catch (error) {
    if (error.code === 'ER_DUP_COLUMN_NAME') {
      console.log("Column profile_photo already exists.");
    } else {
      console.error("Error updating schema:", error);
    }
  } finally {
    await connection.end();
  }
}

updateSchema();
