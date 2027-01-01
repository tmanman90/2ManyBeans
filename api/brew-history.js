import { withCorsAuth, getDb } from './_lib/cors-auth.js';
import { inspectBrews } from './_lib/brewLookup.js';
import { purgeDeletedBeanBrews, listBrews, priorLift, readBrew, recordBrew, setBrewGrind } from './_lib/brewJournal.js';

export default withCorsAuth(async (req, res, token) => {
  if (!token?.uid) return res.status(401).json({ error: 'auth_required' });
  const body = req.body || {};
  if (typeof body !== 'object' || Array.isArray(body) || 'uid' in body || 'ownerId' in body) return res.status(400).json({ error: 'invalid_owner' });
  const db = getDb();
  const user = db.collection('users').doc(token.uid);
  try {
    switch (body.action) {
      case 'record': return res.json(await recordBrew(db, user, body));
      case 'purge': return res.json(await purgeDeletedBeanBrews(db, user, body.beanId));
      case 'list': return res.json(await listBrews(user, body.cursor));
      case 'inspect': return res.json(await inspectBrews(user, body.filter));
      case 'prior-lift': return res.json({ brew: await priorLift(user, body.context) });
      case 'get': {
        const { event } = await readBrew(user, body.beanId, body.sessionId);
        const { snapshot, ...brew } = event;
        return res.json({ brew, recipe: snapshot ? JSON.parse(snapshot) : null });
      }
      case 'grind': return res.json(await setBrewGrind(db, user, body));
      default: return res.status(400).json({ error: 'invalid_action' });
    }
  } catch (error) {
    if ([400, 404, 409].includes(error.status)) return res.status(error.status).json({ message: error.message });
    return res.status(503).json({ message: 'Brew history is unavailable. Try again.' });
  }
});
