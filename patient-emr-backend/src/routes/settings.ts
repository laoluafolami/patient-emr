import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, adminOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { DEFAULT_SETTINGS, SettingKey, loadSettings, validateSetting } from '../utils/settings';

const router = Router();
router.use(authenticate);

export { DEFAULT_SETTINGS, loadSettings };

// GET /api/settings/features — the subset of switches any signed-in UI needs to shape its navigation.
router.get('/features', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { allowDoctorBillingView, allowFrontDeskBillingView } = await loadSettings();
    res.json({ success: true, data: { allowDoctorBillingView, allowFrontDeskBillingView } });
  } catch (error) {
    next(error);
  }
});

router.use(adminOnly);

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
      try {
        updates.push({ key, value: validateSetting(key, body[key]) });
      } catch (err) {
        throw new ApiError(400, (err as Error).message);
      }
    }

    if (updates.length === 0) throw new ApiError(400, 'No valid settings were provided.');

    await prisma.$transaction(
      updates.map(({ key, value }) =>
        prisma.systemSetting.upsert({
          where: { organisationId_key: { organisationId: req.user!.organisationId, key } },
          update: { value: JSON.stringify(value), updatedBy: req.user!.userId },
          create: {
            organisationId: req.user!.organisationId,
            key,
            value: JSON.stringify(value),
            updatedBy: req.user!.userId,
            description: `Setting ${key}`,
          },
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
