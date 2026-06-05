<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/3c0f0c8d-98f8-4124-96e9-e82eccb77994

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Create a MySQL database and apply the schema in [sql/schema.mysql.sql](sql/schema.mysql.sql)
3. Set these environment variables (example values shown):
   `MYSQL_HOST=localhost`
   `MYSQL_PORT=3306`
   `MYSQL_USER=root`
   `MYSQL_PASSWORD=your_password`
   `MYSQL_DATABASE=veb`
   `JWT_SECRET=dev-secret`
   `ADMIN_ACCESS_KEY=vignan123`
   `GEMINI_API_KEY=your_gemini_key`
4. Run the app:
   `npm run dev`
