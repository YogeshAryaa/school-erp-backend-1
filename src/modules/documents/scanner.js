import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

/**
 * Malware-scanning adapter. `scan(buffer)` must resolve { clean: boolean, reason? }.
 * The default "none" provider accepts everything and warns in production; plug in ClamAV/cloud scanning before real use.
 */
export const scanner = {
  async scan() {
    if (env.isProd) logger.warn('Malware scanning is NOT configured; uploads are accepted unscanned');
    return { clean: true };
  },
};
