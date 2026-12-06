export const ok = (res, data = {}, { status = 200, meta = {} } = {}) =>
  res.status(status).json({ success: true, data, meta: { requestId: res.locals.requestId, ...meta } });

export const fail = (res, status, code, message, details = []) =>
  res.status(status).json({ success: false, error: { code, message, details }, meta: { requestId: res.locals.requestId } });
