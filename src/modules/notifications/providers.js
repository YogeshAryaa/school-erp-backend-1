import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { mailer } from './mailer.js';

/** SMS adapter. Only "log" exists (nothing is sent). Implement send({to, text}) for a real gateway (MSG91, Twilio...) and select it here. */
const smsProviders = { log: { async send({ to, text }) { if (env.isProd) { logger.warn('SMS_PROVIDER=log in production: message NOT delivered'); return; } logger.info({ to, text }, 'DEV sms (not sent)'); } } };
export const smsSender = smsProviders[env.SMS_PROVIDER];
export const sendEmail = (d) => mailer.send({ to: d.to, subject: d.subject, text: d.body });
export const sendSms = (d) => smsSender.send({ to: d.to, text: d.body });
