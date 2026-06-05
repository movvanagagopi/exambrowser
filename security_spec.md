# Security Specification - CodeGuard Pro

## 1. Data Invariants
- An exam cannot be created without a valid faculty ID.
- Students can only read published or ongoing exams.
- Submissions can only be written by the student who owns them.
- Submissions for an exam can only be created if the exam status is 'ONGOING'.
- Security logs can only be created by the student during the exam, but cannot be modified or deleted.

## 2. The Dirty Dozen Payloads
1. Attempting to create an exam as a STUDENT role.
2. Attempting to update another student's submission.
3. Attempting to change the `role` field in one's own user profile.
4. Attempting to read exam questions before the exam has started.
5. Attempting to submit after the exam has been marked as COMPLETED.
6. Attempting to inject 1MB string into a question ID.
7. Attempting to create a user profile with `role: "ADMIN"` without being an admin.
8. Attempting to update `score` in a submission from the student side.
9. Attempting to delete an exam as FACULTY if they didn't create it.
10. Attempting to update `startTime` of an exam that is already ONGOING.
11. Attempting to read PII of other students.
12. Attempting to bypass `email_verified` check (if enabled).

## 3. Test Runner (Conceptual)
Tests will verify that these payloads return PERMISSION_DENIED.
