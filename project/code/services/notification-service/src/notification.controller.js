import * as notificationService from './notification.service.js';

export async function sendNotification(req, res, next) {
  try {
    res.status(200).json(await notificationService.sendNotification(req.body));
  } catch (error) {
    next(error);
  }
}

export default { sendNotification };
