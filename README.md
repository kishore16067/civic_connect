# CivicConnect – Civic Issue Reporting System

CivicConnect is a web-based civic issue reporting and management system that connects citizens, government administrators, and staff members. It allows citizens to report public issues, track complaint progress, and receive updates while administrators and staff manage and resolve reported issues.

## 🎯 Problem Statement

Citizens often face difficulties reporting public issues such as damaged roads, drainage problems, garbage accumulation, and water supply issues. Traditional complaint systems may lack transparency, proper tracking, and efficient communication.

CivicConnect provides a centralized digital platform to simplify complaint registration, assignment, tracking, and resolution.

## ✨ Key Features

### Citizen Module
- Citizen registration and login.
- Submit civic complaints.
- Upload complaint photographs.
- Select complaint location.
- Track complaint status.
- View complaint history.
- Manage personal profile.
- Submit feedback on resolved complaints.

### Admin Module
- Admin authentication.
- View and manage complaints.
- Assign complaints to staff.
- Monitor complaint progress.
- Manage staff accounts.
- View feedback and complaint information.

### Staff Module
- Staff authentication.
- View assigned complaints.
- Access complaint details and photographs.
- Update complaint status.
- Add remarks.
- Upload completion photographs.

## 🛠️ Technologies Used

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Node.js, Express.js |
| Database | MySQL |
| Authentication | JWT and HTTP-only cookies |
| Password Security | bcrypt |
| Version Control | Git and GitHub |

## 📁 Project Structure

```text
Civic_Issue_Reporting/
│
├── frontend/
│   ├── index.html
│   ├── login.html
│   ├── register.html
│   ├── report.html
│   ├── my-complaints.html
│   ├── admin-dashboard.html
│   ├── staff-dashboard.html
│   ├── CSS files
│   └── JavaScript files
│
├── backend/
│   ├── middleware/
│   ├── test/
│   ├── server.js
│   ├── db.js
│   ├── package.json
│   ├── .env.example
│   └── migration files
│
├── database/
│   └── schema.sql
│
├── .gitignore
└── README.md
```

## ⚙️ Installation and Setup

### 1. Clone the Repository

```bash
git clone https://github.com/kishore16067/civic_connect.git
```

### 2. Open the Project

```bash
cd Civic_Issue_Reporting
```

### 3. Install Backend Dependencies

```bash
cd backend
npm install
```

### 4. Configure Environment Variables

Create a `.env` file inside the backend folder using `.env.example` as a reference.

Configure the following variables:

```env
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://127.0.0.1:5500

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=your_mysql_user
DB_PASSWORD=your_mysql_password
DB_NAME=your_existing_civicconnect_database

JWT_SECRET=your_long_random_secret
```

Replace the placeholder values with your local configuration. Never upload your actual `.env` file to GitHub.

### 5. Configure MySQL

- Start your MySQL Server.
- Create the `civic_connect` database if it does not already exist.
- Use the provided database schema and migration scripts to prepare the database.
- Configure the database credentials in the backend `.env` file.

**Important:** Back up existing data before running database migrations.

### 6. Start the Backend

From the backend directory:

```bash
npm run dev
```

The backend runs on:

```text
http://localhost:5000
```

### 7. Start the Frontend

Open the `frontend` folder in Visual Studio Code and launch `index.html` using the Live Server extension.

Example:

```text
http://127.0.0.1:5500
```

## 🔐 Security Features

- Password hashing using bcrypt.
- JWT-based authentication.
- HTTP-only authentication cookies.
- Role-based access control.
- Protected API endpoints.
- Environment variables for sensitive configuration.
- Complaint ownership and staff assignment checks.

## 🚀 Future Enhancements

- Cloud deployment.
- Email and SMS notifications.
- Advanced complaint analytics.
- Improved location-based services.
- Mobile application.
- More detailed administrative reports.

## 👨‍💻 Project Information

**Project Name:** CivicConnect – Civic Issue Reporting System

**Project Domain:** Database management system

**Purpose:** To provide a centralized platform for reporting, tracking, and managing civic issues.

---

