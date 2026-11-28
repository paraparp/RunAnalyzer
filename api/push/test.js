// POST /api/push/test — manda una notificación de prueba a los dispositivos del
// usuario autenticado. La usa el botón "Probar" de Ajustes.
import { ensureAuth } from '../_lib/auth.js';
import { sendToUser } from '../_lib/push.js';

export default async function handler(req, res) {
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
