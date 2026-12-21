-- Accounts and Pharmacy departments: new staff roles, separate from Admin.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'ACCOUNTS';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PHARMACIST';
