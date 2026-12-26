import { Request, Response, NextFunction } from 'express';
import prisma from '../config/prisma';
import { ApiResponse } from '../utils/apiResponse';
import { SEJARAH_ORDER_BY } from './sejarah.controller';
import { PROGRAM_ORDER_BY, PROGRAM_INCLUDE, PUSAT_WHERE } from './programKerja.controller';

// Timeline Sejarah PIKI yang tampil di web (hanya PUBLISHED & belum dihapus)
const getSejarahAktif = () =>
  prisma.sejarah.findMany({
    where: { statusSejarah: 'PUBLISHED', deleted_at: null },
    orderBy: SEJARAH_ORDER_BY,
  });

// Program kerja tingkat DPP yang tampil di web
const getProgramAktif = () =>
  prisma.programKerja.findMany({
    where: { statusPublikasi: 'PUBLISHED', deleted_at: null, ...PUSAT_WHERE },
    include: PROGRAM_INCLUDE,
    orderBy: PROGRAM_ORDER_BY,
  });

export const getHomeData = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Fetch all home page related data
    const heroSetting = await prisma.pageSetting.findUnique({ where: { key: 'home_hero' } });
    const programs = await getProgramAktif();
    const history = await getSejarahAktif();
    const team: any[] = []; // await prisma.teamMember.findMany({ orderBy: { order: 'asc' } });
    
    // Construct response matching homeData.ts structure approximately
    // Or return flexible structure
    const data = {
      hero: heroSetting?.value,
      programs: { title: "Program Kami", programs }, // Structuring to match frontend slightly
      history: { title: "Sejarah Kami", items: history },
      team: team,
      // VisiMisi could be another query
    };

    res.json(ApiResponse.success(data));
  } catch (error) {
    next(error);
  }
};

export const getPrograms = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const programs = await getProgramAktif();
    res.json(ApiResponse.success(programs));
  } catch (error) {
    next(error);
  }
};

export const getHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const history = await getSejarahAktif();
    res.json(ApiResponse.success(history));
  } catch (error) {
    next(error);
  }
};

export const getTeam = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const team: any[] = []; // await prisma.teamMember.findMany();
    res.json(ApiResponse.success(team));
  } catch (error) {
    next(error);
  }
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizePreviewUrl(rawUrl: string, baseUrl: string): { pathOnly: string; fullUrl: string } {
  const trimmed = String(rawUrl || '/').trim();
  const baseOrigin = new URL(baseUrl).origin;

  // Izinkan path relatif aman ("/...") — tolak protocol-relative "//..."
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { pathOnly: trimmed, fullUrl: `${baseOrigin}${trimmed}` };
  }

  // Jika URL absolut, pastikan origin cocok dengan host resmi (cegah open redirect & javascript: XSS)
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.origin === baseOrigin
    ) {
      const pathOnly = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      return { pathOnly, fullUrl: `${baseOrigin}${pathOnly}` };
    }
  } catch {
    // Fallback ke root
  }

  return { pathOnly: '/', fullUrl: `${baseOrigin}/` };
}

export const getBotPreview = async (req: Request, res: Response) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '/';

    let title = 'DPP PIKI';
    let description =
      'Website Resmi Dewan Pimpinan Pusat Persatuan Inteligensia Kristen Indonesia (DPP PIKI).';

    const frontendUrl = process.env.FRONTEND_URL || 'https://dpp-piki.org';
    const baseUrl = frontendUrl.replace(/\/+$/, '');
    let image = `${baseUrl}/logo.png`;

    const { pathOnly, fullUrl } = sanitizePreviewUrl(rawUrl, baseUrl);

    if (pathOnly.includes('/news/') || pathOnly.includes('/berita/')) {
      const marker = pathOnly.includes('/berita/') ? '/berita/' : '/news/';
      const slug = pathOnly.split(marker)[1]?.split(/[/?#]/)[0];
      if (slug) {
        const news = await prisma.newsUtama.findFirst({
          where: { slug, statusNewsUtama: 'PUBLISHED' },
        });
        if (news) {
          title = news.judul;
          const plainKonten = news.konten
            ? news.konten.replace(/<[^>]+>/g, '').substring(0, 160)
            : '';
          description = news.ringkasan || plainKonten || description;
          if (news.url_thumbnail_img) {
            let thumbUrl = news.url_thumbnail_img;
            if (/^https?:\/\//i.test(thumbUrl)) {
              thumbUrl = thumbUrl.replace(/^http:\/\//i, 'https://');
            } else {
              thumbUrl = `${baseUrl}/${thumbUrl.replace(/^\/+/, '')}`;
            }
            image = thumbUrl;
          }
        }
      }
    }

    const safeTitle = escapeHtml(title);
    const safeDesc = escapeHtml(description.replace(/[\r\n]+/g, ' '));
    const safeFullUrl = escapeHtml(fullUrl);
    const safeImage = escapeHtml(image);
    const safeImageHttps = escapeHtml(image.replace(/^http:\/\//i, 'https://'));
    const jsRedirectTarget = JSON.stringify(fullUrl).replace(/</g, '\\u003c');

    const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>${safeTitle}</title>
  <meta name="description" content="${safeDesc}">
  <meta property="og:site_name" content="DPP PIKI">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${safeFullUrl}">
  <meta property="og:title" content="${safeTitle}">
  <meta property="og:description" content="${safeDesc}">
  <meta property="og:image" content="${safeImage}">
  <meta property="og:image:secure_url" content="${safeImageHttps}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:type" content="${image.endsWith('.webp') ? 'image/webp' : image.endsWith('.png') ? 'image/png' : 'image/jpeg'}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${safeTitle}">
  <meta name="twitter:description" content="${safeDesc}">
  <meta name="twitter:image" content="${safeImage}">
</head>
<body>
  <p>Redirecting to <a href="${safeFullUrl}">${safeFullUrl}</a>...</p>
  <script>window.location.replace(${jsRedirectTarget});</script>
</body>
</html>`;
    res.type('html').send(html);
  } catch {
    res.status(500).send('Internal Server Error');
  }
};
