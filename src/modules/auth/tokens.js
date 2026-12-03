import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

const ISSUER = 'school-erp';

export const signAccessToken = ({ userId, sessionId, schoolId }) =>
  jwt.sign({ sid: String(sessionId), sch: String(schoolId) }, env.JWT_ACCESS_SECRET, {
    subject: String(userId), issuer: ISSUER, algorithm: 'HS256', expiresIn: `${env.ACCESS_TOKEN_TTL_MIN}m`,
  });

export const verifyAccessToken = (token) =>
  jwt.verify(token, env.JWT_ACCESS_SECRET, { issuer: ISSUER, algorithms: ['HS256'] });
