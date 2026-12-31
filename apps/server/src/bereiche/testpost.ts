import { Router } from 'express';
import type { Dienste } from '../dienste.ts';

/** Nur für Tests, siehe `TESTPOST`. */
export const testpost = ({ post }: Dienste) =>
  Router().get('/test/post', (req, res) => void res.json(post.liegenAn(String(req.query.an))));
