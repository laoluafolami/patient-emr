import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, adminOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';

const router = Router();
router.use(authenticate, adminOnly);

export const DEFAULT_SETTINGS = {
  appointmentDuration: 30,
  maxPerDay: 20,
  advanceBookingDays: 30,
  sessionTimeout: 60,
  maxLoginAttempts: 5,
  passwordExpiryDays: 90,
  require2FA: false,
  emailNotifications: true,
  appointmentReminders: true,
  labResultAlerts: true,
  systemAlerts: true,
  labResultsRetention: 7,
  activityLogsRetention: 90,
  backupFrequency: 'daily',
} as const;

type SettingKey = keyof typeof DEFAULT_SETTINGS;

const loadSettings = async (): Promise<Record<SettingKey, unknown>> => {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: Object.keys(DEFAULT_SETTINGS) } } });
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      settings[row.key] = JSON.parse(row.value);
    } catch {
      settings[row.key] = row.value;
    }
  }
  return settings as Record<SettingKey, unknown>;
};

// GET /api/settings — persisted settings merged with defaults
router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const settings = await loadSettings();
    res.json({ success: true, data: { settings } });
  } catch (error) {
    next(error);
  }
});

// PUT /api/settings — update any subset of known settings
router.put('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body || {};
    const updates: Array<{ key: SettingKey; value: unknown }> = [];

    for (const key of Object.keys(DEFAULT_SETTINGS) as SettingKey[]) {
      if (body[key] === undefined) continue;
      const expected = typeof DEFAULT_SETTINGS[key];
      if (typeof body[key] !== expected) {
        throw new ApiError(400, `Invalid value for ${key}: expected a ${expected}.`);
      }
      if (expected === 'number') {
        const n = body[key] as number;
        if (!Number.isFinite(n) || n < 0) throw new ApiError(400, `Invalid value for ${key}: must be a non-negative number.`);
      }
      if (key === 'backupFrequency') {
        const allowed = ['hourly', 'daily', 'weekly', 'monthly'];
        if (!allowed.includes(String(body[key]))) throw new ApiError(400, `Invalid backup frequency.`);
      }
      updates.push({ key, value: body[key] });
    }

    if (updates.length === 0) throw new ApiError(400, 'No valid settings were provided.');

    await prisma.$transaction(
      updates.map(({ key, value }) =>
        prisma.systemSetting.upsert({
          where: { key },
          update: { value: JSON.stringify(value), updatedBy: req.user!.userId },
          create: { key, value: JSON.stringify(value), updatedBy: req.user!.userId, description: `Setting ${key}` },
        })
      )
    );

    await logActivity(req.user!.userId, 'SETTINGS_UPDATED', 'settings', undefined, { keys: updates.map((u) => u.key) }, req);
    const settings = await loadSettings();
    res.json({ success: true, message: 'Settings saved successfully.', data: { settings } });
  } catch (error) {
    next(error);
  }
});

export default router;
