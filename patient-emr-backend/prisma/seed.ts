/**
 * Database seed script
 * Creates the initial admin user for the Patient EMR System
 *
 * Run with: npx ts-node prisma/seed.ts
 */

import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { nextPatientId } from '../src/utils/patientId';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding database...\n');

  // Create admin user
  const adminEmail = 'admin@emr.health';
  const adminPassword = 'Admin@EMR2024!';

  const existingAdmin = await prisma.user.findUnique({
    where: { email: adminEmail },
  });

  if (existingAdmin) {
    console.log('✓ Admin user already exists:', adminEmail);
  } else {
    const hashedPassword = await bcrypt.hash(adminPassword, 12);

    await prisma.user.create({
      data: {
        email: adminEmail,
        password: hashedPassword,
        firstName: 'System',
        lastName: 'Administrator',
        role: 'ADMIN',
        status: 'ACTIVE',
        emailVerified: true,
      },
    });

    console.log('✓ Admin user created:');
    console.log('  Email:', adminEmail);
    console.log('  Password:', adminPassword);
    console.log('  Role: ADMIN\n');
    console.log('  ⚠️  IMPORTANT: Change this password after first login!\n');
  }

  // Create a sample doctor
  const doctorEmail = 'dr.smith@emr.health';
  const existingDoctor = await prisma.user.findUnique({ where: { email: doctorEmail } });

  if (!existingDoctor) {
    const hashedPassword = await bcrypt.hash('Doctor@EMR2024!', 12);
    await prisma.user.create({
      data: {
        email: doctorEmail,
        password: hashedPassword,
        firstName: 'James',
        lastName: 'Smith',
        role: 'DOCTOR',
        status: 'ACTIVE',
        emailVerified: true,
        doctorProfile: {
          create: {
            specialization: 'General Practice',
            department: 'Outpatient',
          },
        },
      },
    });
    console.log('✓ Sample doctor created:', doctorEmail, '/ Doctor@EMR2024!');
  }

  // Create a sample nurse
  const nurseEmail = 'nurse.johnson@emr.health';
  const existingNurse = await prisma.user.findUnique({ where: { email: nurseEmail } });

  if (!existingNurse) {
    const hashedPassword = await bcrypt.hash('Nurse@EMR2024!', 12);
    await prisma.user.create({
      data: {
        email: nurseEmail,
        password: hashedPassword,
        firstName: 'Sarah',
        lastName: 'Johnson',
        role: 'NURSE',
        status: 'ACTIVE',
        emailVerified: true,
        nurseProfile: {
          create: {
            department: 'Outpatient',
          },
        },
      },
    });
    console.log('✓ Sample nurse created:', nurseEmail, '/ Nurse@EMR2024!');
  }

  // Create a sample patient
  const patientEmail = 'patient.doe@example.com';
  const existingPatient = await prisma.user.findUnique({ where: { email: patientEmail } });

  if (!existingPatient) {
    const hashedPassword = await bcrypt.hash('Patient@EMR2024!', 12);
    await prisma.user.create({
      data: {
        email: patientEmail,
        password: hashedPassword,
        firstName: 'John',
        lastName: 'Doe',
        role: 'PATIENT',
        status: 'ACTIVE',
        emailVerified: true,
        patientProfile: {
          create: {
            patientId: await nextPatientId(prisma),
            bloodType: 'O+',
          },
        },
      },
    });
    console.log('✓ Sample patient created:', patientEmail, '/ Patient@EMR2024!');
  }

  // ── Additional demo users ────────────────────────────────────────────────
  const demoPassword = await bcrypt.hash('Doctor@EMR2024!', 12);
  const demoPasswordNurse = await bcrypt.hash('Nurse@EMR2024!', 12);
  const demoPasswordPatient = await bcrypt.hash('Patient@EMR2024!', 12);

  const ensureDoctor = async (email: string, firstName: string, lastName: string, specialization: string, department: string) => {
    const existing = await prisma.user.findUnique({ where: { email }, include: { doctorProfile: true } });
    if (existing) return existing;
    return prisma.user.create({
      data: {
        email, password: demoPassword, firstName, lastName, role: 'DOCTOR', status: 'ACTIVE', emailVerified: true,
        doctorProfile: { create: { specialization, department, licenseNumber: `MD-${Math.floor(100000 + Math.random() * 899999)}` } },
      },
      include: { doctorProfile: true },
    });
  };

  const ensureNurse = async (email: string, firstName: string, lastName: string, department: string) => {
    const existing = await prisma.user.findUnique({ where: { email }, include: { nurseProfile: true } });
    if (existing) return existing;
    return prisma.user.create({
      data: {
        email, password: demoPasswordNurse, firstName, lastName, role: 'NURSE', status: 'ACTIVE', emailVerified: true,
        nurseProfile: { create: { department, licenseNumber: `RN-${Math.floor(100000 + Math.random() * 899999)}` } },
      },
      include: { nurseProfile: true },
    });
  };

  const ensurePatient = async (
    email: string, firstName: string, lastName: string,
    profile: { bloodType: string; allergies: string; emergencyContact: string; emergencyPhone: string; address: string; insuranceNumber: string },
    dateOfBirth: string, phone: string
  ) => {
    const existing = await prisma.user.findUnique({ where: { email }, include: { patientProfile: true } });
    if (existing) {
      if (!existing.phone || !existing.dateOfBirth) {
        await prisma.user.update({ where: { id: existing.id }, data: { phone, dateOfBirth: new Date(dateOfBirth) } });
      }
      if (existing.patientProfile && !existing.patientProfile.allergies) {
        await prisma.patientProfile.update({ where: { id: existing.patientProfile.id }, data: { ...profile } });
      }
      return existing;
    }
    return prisma.user.create({
      data: {
        email, password: demoPasswordPatient, firstName, lastName, role: 'PATIENT', status: 'ACTIVE', emailVerified: true,
        phone, dateOfBirth: new Date(dateOfBirth),
        patientProfile: { create: { ...profile, patientId: await nextPatientId(prisma) } },
      },
      include: { patientProfile: true },
    });
  };

  const doctorLee = await ensureDoctor('dr.lee@emr.health', 'Sarah', 'Lee', 'Cardiology', 'Cardiology');
  const doctorChen = await ensureDoctor('dr.chen@emr.health', 'Michael', 'Chen', 'Dermatology', 'Dermatology');
  const nurseChen = await ensureNurse('nurse.chen@emr.health', 'Emily', 'Chen', 'Outpatient');

  const ensureStaff = async (email: string, firstName: string, lastName: string, role: 'FRONT_DESK' | 'LAB_TECHNICIAN', password: string) => {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.role !== role) await prisma.user.update({ where: { id: existing.id }, data: { role } });
      return existing;
    }
    return prisma.user.create({
      data: { email, password: await bcrypt.hash(password, 12), firstName, lastName, role, status: 'ACTIVE', emailVerified: true },
    });
  };
  await ensureStaff('frontdesk@emr.health', 'Grace', 'Adeyemi', 'FRONT_DESK', 'FrontDesk@EMR2024!');
  await ensureStaff('labtech@emr.health', 'Tunde', 'Bakare', 'LAB_TECHNICIAN', 'LabTech@EMR2024!');

  const doctorSmith = (await prisma.user.findUnique({ where: { email: 'dr.smith@emr.health' }, include: { doctorProfile: true } }))!;
  const nurseJohnson = (await prisma.user.findUnique({ where: { email: 'nurse.johnson@emr.health' }, include: { nurseProfile: true } }))!;

  const patientDoe = await ensurePatient(
    'patient.doe@example.com', 'John', 'Doe',
    { bloodType: 'O+', allergies: 'Penicillin', emergencyContact: 'Jane Doe', emergencyPhone: '+1 (555) 014-2290', address: '42 Maple Street, Springfield', insuranceNumber: 'INS-8841203' },
    '1985-04-12', '+1 (555) 014-1001'
  );
  const patientJohnson = await ensurePatient(
    'mary.johnson@example.com', 'Mary', 'Johnson',
    { bloodType: 'A-', allergies: 'None known', emergencyContact: 'David Johnson', emergencyPhone: '+1 (555) 014-3321', address: '18 Oak Avenue, Springfield', insuranceNumber: 'INS-7740119' },
    '1972-09-03', '+1 (555) 014-1002'
  );
  const patientChen = await ensurePatient(
    'robert.chen@example.com', 'Robert', 'Chen',
    { bloodType: 'B+', allergies: 'Sulfa drugs', emergencyContact: 'Linda Chen', emergencyPhone: '+1 (555) 014-4478', address: '305 Pine Road, Springfield', insuranceNumber: 'INS-6612930' },
    '1990-01-27', '+1 (555) 014-1003'
  );
  const patientWilliams = await ensurePatient(
    'sarah.williams@example.com', 'Sarah', 'Williams',
    { bloodType: 'AB+', allergies: 'Latex', emergencyContact: 'Tom Williams', emergencyPhone: '+1 (555) 014-5520', address: '77 Cedar Lane, Springfield', insuranceNumber: 'INS-5598821' },
    '1998-06-15', '+1 (555) 014-1004'
  );

  const now = new Date();
  const at = (days: number, hour: number, minute = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, minute, 0, 0);
    return d;
  };

  const doctorProfiles = {
    smith: doctorSmith.doctorProfile!,
    lee: doctorLee.doctorProfile!,
    chen: doctorChen.doctorProfile!,
  };

  // ── Clinical demo data (only when the demo patient has no appointments) ──
  const existingAppointments = await prisma.appointment.count({ where: { patientId: patientDoe.id } });
  if (existingAppointments === 0) {
    const lab = (values: Array<[string, string, string?]>) =>
      JSON.stringify(Object.fromEntries(values.map(([name, value, flag]) => [name, { value, flag: flag || 'normal' }])));

    // John Doe ───────────────────────────────────────────────────────────────
    const doeProfileId = patientDoe.patientProfile!.id;
    const doeVitals = [
      { temperature: 36.6, systolicBP: 120, diastolicBP: 80, heartRate: 72, respiratoryRate: 16, oxygenSaturation: 98, weight: 81.4, height: 178, recordedAt: at(0, 8, 45), notes: 'Routine check' },
      { temperature: 36.8, systolicBP: 118, diastolicBP: 79, heartRate: 70, respiratoryRate: 15, oxygenSaturation: 99, weight: 81.8, height: 178, recordedAt: at(-21, 9, 10) },
      { temperature: 36.5, systolicBP: 124, diastolicBP: 82, heartRate: 76, respiratoryRate: 16, oxygenSaturation: 97, weight: 82.1, height: 178, recordedAt: at(-63, 10, 30) },
      { temperature: 36.7, systolicBP: 121, diastolicBP: 78, heartRate: 74, respiratoryRate: 16, oxygenSaturation: 98, weight: 82.9, height: 178, recordedAt: at(-95, 9, 0) },
    ];
    for (const v of doeVitals) await prisma.vitalSign.create({ data: { ...v, patientProfileId: doeProfileId, nurseProfileId: nurseJohnson.nurseProfile!.id } });

    await prisma.patientRecord.createMany({
      data: [
        { patientProfileId: doeProfileId, nurseProfileId: nurseJohnson.nurseProfile!.id, chiefComplaint: 'Routine vitals check', symptoms: 'None', observations: 'Vitals within normal limits. Patient alert and oriented.', notes: 'Advised to continue current medication.', recordedAt: at(-1, 9, 5) },
        { patientProfileId: doeProfileId, nurseProfileId: nurseChen.nurseProfile!.id, chiefComplaint: 'Blood pressure review', symptoms: 'Occasional mild headache', observations: 'BP 124/82, HR 76. No acute distress.', notes: 'Scheduled follow-up with Dr. Smith.', recordedAt: at(-21, 9, 20) },
      ],
    });

    const appt1 = await prisma.appointment.create({ data: { patientId: patientDoe.id, doctorId: doctorSmith.id, scheduledAt: at(-30, 10, 0), duration: 30, status: 'COMPLETED', reason: 'Annual checkup', notes: 'Routine annual physical' } });
    const appt2 = await prisma.appointment.create({ data: { patientId: patientDoe.id, doctorId: doctorLee.id, scheduledAt: at(-12, 14, 30), duration: 30, status: 'COMPLETED', reason: 'Follow-up consultation' } });
    await prisma.appointment.create({ data: { patientId: patientDoe.id, doctorId: doctorSmith.id, scheduledAt: at(2, 10, 30), duration: 30, status: 'CONFIRMED', reason: 'Blood pressure review' } });
    await prisma.appointment.create({ data: { patientId: patientDoe.id, doctorId: doctorChen.id, scheduledAt: at(5, 15, 0), duration: 30, status: 'SCHEDULED', reason: 'Skin examination' } });

    const consult1 = await prisma.consultation.create({
      data: {
        patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, appointmentId: appt1.id,
        chiefComplaint: 'Annual physical examination', diagnosis: 'Essential hypertension, well controlled',
        notes: 'BP 120/80. Heart sounds normal. Continue Lisinopril 10mg. Reduce sodium intake and exercise 30 minutes daily.',
        followUpDate: at(21, 10, 0), status: 'completed', startedAt: at(-30, 10, 5), completedAt: at(-30, 10, 28),
      },
    });
    await prisma.report.create({
      data: {
        consultationId: consult1.id, doctorProfileId: doctorProfiles.smith.id, title: 'Annual Health Assessment',
        content: 'Patient is a 40-year-old male presenting for annual physical. Vitals stable, BP 120/80 mmHg, HR 72 bpm. Lipid panel shows mildly elevated LDL; lifestyle modifications discussed. Continue current antihypertensive therapy. Return in 3 months for follow-up.',
        createdAt: at(-30, 10, 35),
      },
    });

    const consult2 = await prisma.consultation.create({
      data: {
        patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.lee.id, appointmentId: appt2.id,
        chiefComplaint: 'Palpitations after exercise', diagnosis: 'Benign sinus tachycardia, no arrhythmia detected',
        notes: 'ECG normal sinus rhythm. No structural abnormality on examination. Reassurance provided; hydrate well during exercise.',
        status: 'completed', startedAt: at(-12, 14, 32), completedAt: at(-12, 14, 55),
      },
    });
    await prisma.report.create({
      data: {
        consultationId: consult2.id, doctorProfileId: doctorProfiles.lee.id, title: 'Cardiology Consultation Summary',
        content: '12-lead ECG demonstrates normal sinus rhythm at 74 bpm with no ST-T changes. Episodes are consistent with physiological sinus tachycardia related to exertion. No further cardiac workup required at this time.',
        createdAt: at(-12, 15, 5),
      },
    });

    await prisma.labResult.createMany({
      data: [
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Complete Blood Count', testDate: at(-11, 9, 0), status: 'REVIEWED', results: lab([['Hemoglobin', '15.1 g/dL'], ['White Blood Cells', '6.8 K/uL'], ['Platelets', '250 K/uL'], ['Hematocrit', '44.2 %']]), notes: 'All parameters within normal limits.' },
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Lipid Panel', testDate: at(-9, 9, 0), status: 'COMPLETED', results: lab([['Total Cholesterol', '228 mg/dL', 'high'], ['LDL Cholesterol', '152 mg/dL', 'high'], ['HDL Cholesterol', '41 mg/dL'], ['Triglycerides', '148 mg/dL']]), notes: 'LDL elevated — dietary counselling provided.' },
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Thyroid Function', testDate: at(-6, 9, 0), status: 'REVIEWED', results: lab([['TSH', '2.1 mIU/L'], ['Free T4', '1.2 ng/dL']]), notes: 'Euthyroid.' },
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Vitamin D, 25-Hydroxy', testDate: at(-2, 9, 0), status: 'PENDING', notes: 'Awaiting laboratory processing.' },
      ],
    });

    await prisma.prescription.createMany({
      data: [
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, medicationName: 'Lisinopril', dosage: '10 mg', frequency: 'Once daily', startDate: at(-90, 9, 0), endDate: at(30, 9, 0), instructions: 'Take in the morning with or without food.', isActive: true },
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, medicationName: 'Atorvastatin', dosage: '20 mg', frequency: 'Once at bedtime', startDate: at(-30, 9, 0), endDate: at(60, 9, 0), instructions: 'Take at bedtime. Report muscle pain promptly.', isActive: true },
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.lee.id, medicationName: 'Metformin', dosage: '500 mg', frequency: 'Twice daily with meals', startDate: at(-60, 9, 0), endDate: at(5, 9, 0), instructions: 'Take with breakfast and dinner.', isActive: true },
        { patientProfileId: doeProfileId, doctorProfileId: doctorProfiles.smith.id, medicationName: 'Amoxicillin', dosage: '500 mg', frequency: 'Three times daily', startDate: at(-150, 9, 0), endDate: at(-140, 9, 0), instructions: 'Complete the full course.', isActive: false },
      ],
    });

    await prisma.message.createMany({
      data: [
        { senderId: doctorSmith.id, receiverId: patientDoe.id, subject: 'Lipid panel results', content: 'Your recent lipid panel results are available. LDL is mildly elevated at 152 mg/dL. Please continue Atorvastatin as prescribed and reduce saturated fat intake. We will recheck in 3 months.', isRead: false, createdAt: at(-2, 11, 15) },
        { senderId: doctorLee.id, receiverId: patientDoe.id, subject: 'Cardiology follow-up', content: 'Your ECG was normal. Keep hydrated during exercise and contact us if palpitations occur at rest.', isRead: true, readAt: at(-4, 8, 30), createdAt: at(-5, 16, 40) },
        { senderId: patientDoe.id, receiverId: doctorSmith.id, subject: 'Medication refill', content: 'Hello Dr. Smith, could you please renew my Lisinopril prescription? I have about two weeks left.', isRead: true, readAt: at(-1, 9, 10), createdAt: at(-1, 8, 55) },
        { senderId: nurseJohnson.id, receiverId: patientDoe.id, subject: 'Appointment reminder', content: 'This is a reminder of your blood pressure review appointment in 2 days. Please arrive 10 minutes early for vitals.', isRead: false, createdAt: at(0, 8, 0) },
      ],
    });

    // Mary Johnson ───────────────────────────────────────────────────────────
    const johnsonProfileId = patientJohnson.patientProfile!.id;
    for (const v of [
      { temperature: 37.1, systolicBP: 134, diastolicBP: 86, heartRate: 82, respiratoryRate: 18, oxygenSaturation: 97, weight: 68.2, height: 164, recordedAt: at(-2, 10, 15), notes: 'Mild hypertension noted' },
      { temperature: 36.9, systolicBP: 130, diastolicBP: 84, heartRate: 80, respiratoryRate: 17, oxygenSaturation: 98, weight: 68.6, height: 164, recordedAt: at(-35, 9, 40) },
    ]) await prisma.vitalSign.create({ data: { ...v, patientProfileId: johnsonProfileId, nurseProfileId: nurseJohnson.nurseProfile!.id } });

    await prisma.patientRecord.create({
      data: { patientProfileId: johnsonProfileId, nurseProfileId: nurseJohnson.nurseProfile!.id, chiefComplaint: 'Dizziness when standing', symptoms: 'Lightheadedness, fatigue', observations: 'BP 134/86 sitting, 128/80 standing. No fall. Hydration advised.', notes: 'Referred to Dr. Smith.', recordedAt: at(-2, 10, 30) },
    });

    const maryAppt1 = await prisma.appointment.create({ data: { patientId: patientJohnson.id, doctorId: doctorSmith.id, scheduledAt: at(-14, 11, 0), status: 'COMPLETED', reason: 'Dizziness and fatigue' } });
    await prisma.appointment.create({ data: { patientId: patientJohnson.id, doctorId: doctorSmith.id, scheduledAt: at(1, 9, 30), status: 'CONFIRMED', reason: 'Follow-up review' } });

    const maryConsult = await prisma.consultation.create({
      data: {
        patientProfileId: johnsonProfileId, doctorProfileId: doctorProfiles.smith.id, appointmentId: maryAppt1.id,
        chiefComplaint: 'Dizziness when standing for one week', diagnosis: 'Orthostatic hypotension, likely dehydration',
        notes: 'Increased fluid intake, slow position changes. Review antihypertensive dose at follow-up.',
        status: 'completed', startedAt: at(-14, 11, 2), completedAt: at(-14, 11, 25),
      },
    });
    await prisma.report.create({ data: { consultationId: maryConsult.id, doctorProfileId: doctorProfiles.smith.id, title: 'Orthostatic Hypotension Evaluation', content: 'Symptomatic orthostatic drop in blood pressure without syncope. Symptoms are consistent with volume depletion. Conservative measures advised; reassess in two weeks.', createdAt: at(-14, 11, 35) } });

    await prisma.labResult.createMany({
      data: [
        { patientProfileId: johnsonProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Basic Metabolic Panel', testDate: at(-12, 8, 30), status: 'REVIEWED', results: lab([['Sodium', '139 mmol/L'], ['Potassium', '4.1 mmol/L'], ['Creatinine', '0.9 mg/dL'], ['Glucose', '98 mg/dL']]), notes: 'Normal electrolytes.' },
        { patientProfileId: johnsonProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Hemoglobin A1c', testDate: at(-12, 8, 30), status: 'COMPLETED', results: lab([['HbA1c', '5.9 %', 'high']]), notes: 'Prediabetic range — lifestyle changes advised.' },
      ],
    });
    await prisma.prescription.createMany({
      data: [
        { patientProfileId: johnsonProfileId, doctorProfileId: doctorProfiles.smith.id, medicationName: 'Amlodipine', dosage: '5 mg', frequency: 'Once daily', startDate: at(-40, 9, 0), endDate: at(50, 9, 0), instructions: 'Take at the same time each day.', isActive: true },
        { patientProfileId: johnsonProfileId, doctorProfileId: doctorProfiles.smith.id, medicationName: 'Ferrous Sulfate', dosage: '325 mg', frequency: 'Once daily', startDate: at(-14, 9, 0), endDate: at(16, 9, 0), instructions: 'Take with vitamin C on an empty stomach.', isActive: true },
      ],
    });
    await prisma.message.createMany({
      data: [
        { senderId: patientJohnson.id, receiverId: doctorSmith.id, subject: 'Still feeling dizzy', content: 'Hello Doctor, the dizziness is better but still happens in the morning. Should I be worried?', isRead: false, createdAt: at(-1, 14, 20) },
        { senderId: doctorSmith.id, receiverId: patientJohnson.id, subject: 'Re: Still feeling dizzy', content: 'Thanks for the update. Try rising slowly and drinking a glass of water before getting up. We will review everything at your follow-up.', isRead: true, readAt: at(-1, 15, 5), createdAt: at(-1, 15, 0) },
      ],
    });

    // Robert Chen ────────────────────────────────────────────────────────────
    const chenProfileId = patientChen.patientProfile!.id;
    await prisma.vitalSign.create({ data: { patientProfileId: chenProfileId, nurseProfileId: nurseChen.nurseProfile!.id, temperature: 38.2, systolicBP: 112, diastolicBP: 72, heartRate: 96, respiratoryRate: 20, oxygenSaturation: 97, weight: 74.0, height: 175, recordedAt: at(-1, 13, 10), notes: 'Low-grade fever' } });
    await prisma.patientRecord.create({ data: { patientProfileId: chenProfileId, nurseProfileId: nurseChen.nurseProfile!.id, chiefComplaint: 'Fever and sore throat', symptoms: 'Fever 38.2°C, sore throat, fatigue for 2 days', observations: 'Throat mildly erythematous. No shortness of breath.', notes: 'Swab taken; see doctor if fever persists.', recordedAt: at(-1, 13, 20) } });
    await prisma.appointment.create({ data: { patientId: patientChen.id, doctorId: doctorSmith.id, scheduledAt: at(0, 15, 30), status: 'SCHEDULED', reason: 'Fever and sore throat' } });
    await prisma.labResult.create({ data: { patientProfileId: chenProfileId, doctorProfileId: doctorProfiles.smith.id, testName: 'Rapid Strep Test', testDate: at(-1, 13, 45), status: 'COMPLETED', results: lab([['Strep A Antigen', 'Negative', 'low']]), notes: 'Rapid antigen negative.' } });
    await prisma.prescription.create({ data: { patientProfileId: chenProfileId, doctorProfileId: doctorProfiles.smith.id, medicationName: 'Paracetamol', dosage: '500 mg', frequency: 'Every 6 hours as needed', startDate: at(-1, 13, 50), endDate: at(4, 13, 50), instructions: 'Do not exceed 4 g in 24 hours.', isActive: true } });

    // Sarah Williams ──────────────────────────────────────────────────────────
    const williamsProfileId = patientWilliams.patientProfile!.id;
    await prisma.vitalSign.create({ data: { patientProfileId: williamsProfileId, nurseProfileId: nurseJohnson.nurseProfile!.id, temperature: 36.4, systolicBP: 110, diastolicBP: 70, heartRate: 68, respiratoryRate: 14, oxygenSaturation: 99, weight: 59.5, height: 168, recordedAt: at(-3, 11, 0) } });
    const sarahAppt = await prisma.appointment.create({ data: { patientId: patientWilliams.id, doctorId: doctorLee.id, scheduledAt: at(-3, 11, 15), status: 'COMPLETED', reason: 'Palpitations evaluation' } });
    await prisma.appointment.create({ data: { patientId: patientWilliams.id, doctorId: doctorLee.id, scheduledAt: at(7, 14, 0), status: 'SCHEDULED', reason: 'Cardiology follow-up' } });
    const sarahConsult = await prisma.consultation.create({ data: { patientProfileId: williamsProfileId, doctorProfileId: doctorProfiles.lee.id, appointmentId: sarahAppt.id, chiefComplaint: 'Intermittent palpitations', diagnosis: 'Likely caffeine-induced palpitations', notes: 'ECG normal. Advised to reduce caffeine intake and keep a symptom diary.', status: 'completed', startedAt: at(-3, 11, 17), completedAt: at(-3, 11, 40) } });
    await prisma.report.create({ data: { consultationId: sarahConsult.id, doctorProfileId: doctorProfiles.lee.id, title: 'Palpitation Assessment Report', content: 'Holter monitor ordered for correlation. Resting ECG normal sinus rhythm. Strong temporal relationship with caffeine intake reported by patient.', createdAt: at(-3, 11, 50) } });
    await prisma.labResult.create({ data: { patientProfileId: williamsProfileId, doctorProfileId: doctorProfiles.lee.id, testName: 'Thyroid Function', testDate: at(-3, 10, 30), status: 'REVIEWED', results: lab([['TSH', '1.8 mIU/L'], ['Free T4', '1.1 ng/dL']]), notes: 'Normal thyroid studies.' } });

    console.log('✓ Clinical demo data created for 4 patients');
  }

  console.log('\n✅ Database seeded successfully!');
  console.log('\n📋 Test Credentials:');
  console.log('  Admin:   admin@emr.health       / Admin@EMR2024!');
  console.log('  Doctor:  dr.smith@emr.health     / Doctor@EMR2024!');
  console.log('  Nurse:   nurse.johnson@emr.health / Nurse@EMR2024!');
  console.log('  Front Desk: frontdesk@emr.health / FrontDesk@EMR2024!');
  console.log('  Lab Tech:   labtech@emr.health / LabTech@EMR2024!');
  console.log('  Patient: patient.doe@example.com  / Patient@EMR2024!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
