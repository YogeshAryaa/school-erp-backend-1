import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import nodemailer from 'nodemailer';

/**
 * Provider adapter. Implementations expose send({to, subject, text}).
 * The log provider never prints reset links in production.
 */
const providers = {
  log: {
    async send({ to, subject, text }) {
      if (env.isProd) { logger.warn({ subject }, 'MAIL_PROVIDER=log in production: message NOT delivered'); return; }
      logger.info({ to, subject, text }, 'DEV mail (not sent)');
    },
  },
  smtp: {
    async send({ to, subject, text }) {
      const transport = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
      });
      await transport.sendMail({ from: env.MAIL_FROM, to, subject, text });
    },
  },
};
export const mailer = providers[env.MAIL_PROVIDER];
