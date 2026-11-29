// ============================================================================
// /api/sync — sincronización programada del cache que leen las tools del MCP.
//
// Es el CARRIL CARO de mcp-sync: login en Garmin, actividades con running
// dynamics, salud/sueño y el backlog de enriquecido de Strava. Son decenas de
// peticiones a terceros: no pueden colgar de una tool del MCP, así que viven aquí
// y las dispara el cron (.github/workflows/sync.yml, cada 30 min: NO `crons` de
// vercel.json, que en plan Hobby solo permite una ejecución diaria). Con esto
// corriendo, el carril barato del MCP encuentra el cache ya fresco y no hace
// trabajo extra.
//
// Auth: cabecera `Authorization: Bearer $CRON_SECRET` (Vercel Cron la manda sola
// si la variable existe). Sin CRON_SECRET configurado se rechaza todo: este
// endpoint mueve credenciales de terceros y no puede quedar abierto.
// ============================================================================
import { runFullSync, listSyncableUsers } from './_lib/mcp-sync.js';
import { notifyUser, sendToUser } from './_lib/push.js';
import { ensureAuth } from './_lib/auth.js';
import { withSentry } from './_lib/sentry.js';

// El sync completo de un usuario (Garmin + backlog) puede irse a minutos.
export const config = { maxDuration: 300 };

// Notificación de prueba del usuario autenticado (botón de Ajustes). Vive aquí y
// no en su propio archivo porque el plan Hobby de Vercel admite como mucho 12
// funciones serverless; `/api/push/test` llega por un rewrite de vercel.json.
export async function pushTest(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const user = await ensureAuth(req, res);
  if (!user) return;
  try {
    const r = await sendToUser(user.id, {
      title: 'Avisos activados',
      body: 'Te escribiré por la mañana con la sesión de hoy y al sincronizar lo que corras.',
      tag: 'push-test',
      url: '/',
    });
    if (r.error) return res.status(500).json(r);
    res.json(r);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

async function handler(req, res) {
  if (req.query?.action === 'push-test') return pushTest(req, res);
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).end();

  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(500).json({ error: 'Falta CRON_SECRET en el servidor' });
  const header = req.headers.authorization || '';
  if (header !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });

  // `?user=<uuid>` sincroniza uno solo; `?force=1` ignora los TTL.
  const user = req.query?.user || null;
  const force = req.query?.force === '1' || req.query?.force === 'true';
  const backfill = req.query?.backfill !== '0';

  try {
    const users = user ? [user] : await listSyncableUsers();
    const results = [];
    // En serie: cada usuario hace login en Garmin y varias decenas de requests.
    // En paralelo se dispararían los rate limits de Strava y Garmin a la vez.
    for (const id of users) {
      let result;
      try {
        result = await runFullSync(id, { force, backfill });
      } catch (e) {
        result = { userId: id, error: e.message };
      }
      // Avisos push con los datos recién sincronizados (aviso de la mañana y
      // revisión de la sesión). Un fallo aquí no tumba el sync.
      try {
        result.push = await notifyUser(id);
      } catch (e) {
        result.push = { error: e.message };
      }
      results.push(result);
    }
    res.json({ users: users.length, results });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}

export default withSentry(handler);
