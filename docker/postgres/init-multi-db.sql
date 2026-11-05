-- Khởi tạo 5 Databases độc lập (Database-per-Service) cho 5 Microservices của GiftMatch
SELECT 'CREATE DATABASE user_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'user_db')\gexec
SELECT 'CREATE DATABASE catalog_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'catalog_db')\gexec
SELECT 'CREATE DATABASE matching_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'matching_db')\gexec
SELECT 'CREATE DATABASE reminder_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'reminder_db')\gexec
SELECT 'CREATE DATABASE billing_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'billing_db')\gexec
