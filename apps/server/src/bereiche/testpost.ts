import { Router } from 'express';
import { z } from 'zod';
import type { Dienste } from '../dienste.ts';

/** Nur für Tests, siehe `TESTPOST`. */
export const testpost = ({ post, push }: Dienste) =>
  Router()
    .get('/test/post', (req, res) => void res.json(post.liegenAn(String(req.query.an))))
    /** Was an dieses Gerät gegangen wäre. Auch was gerade noch unterwegs ist, zählt mit. */
    .get('/test/push', async (req, res) => {
      await push.fertig();
      res.json(push.liegend?.liegenAn(String(req.query.an)));
    })
    /** Der Pushdienst kennt dieses Gerät nicht mehr. */
    .post('/test/push/ungueltig', (req, res) => {
      push.liegend?.vergiss(z.object({ endpunkt: z.string() }).parse(req.body).endpunkt);
      res.status(204).end();
    });
