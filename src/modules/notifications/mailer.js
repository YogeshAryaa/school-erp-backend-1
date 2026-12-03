import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';

/**
 * Provider adapter. Only the "log" provider exists (development). Add SES/SendGrid/etc. implementing send({to, subject, text}).
 * The log provider never prints reset links in production.
 */
const providers = {
  log: {
    async send({ to, subject, text }) {
      if (env.isProd) { logger.warn({ subject }, 'MAIL_PROVIDER=log in production: message NOT delivered'); return; }
      logger.info({ to, subject, text }, 'DEV mail (not sent)');
    },
  },
};
export const mailer = providers[env.MAIL_PROVIDER];
