import express from 'express';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { errorHandler } from './middlewares/error.middleware';
import { env } from './config/env';

const app = express();
app.set('trust proxy', 1);

const allowedOrigins = env.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowAllInDev =
  allowedOrigins.includes('*') && env.NODE_ENV !== 'production';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (
        allowAllInDev ||
        allowedOrigins.includes(origin) ||
        origin === env.FRONTEND_URL
      ) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} tidak diizinkan oleh CORS`));
    },
    credentials: true,
  }),
);
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));
app.use(morgan('dev'));

// NEWS
import newsRoutes from './routes/newsUtama.routes';
import newsTags from './routes/newsTag.routes';
import newsKategori from './routes/newsKategori.routes';



// PROFIL CABANG
import cabangRoutes from './routes/cabang.routes';
import sejarahRoutes from './routes/sejarah.routes';

// STRUKTUR ORGANISASI
import strukturOrganisasiRoutes from './routes/strukturOrganisasi.routes';
import periodeKepengurusan from './routes/periodeKepengurusan.routes';
import jabatan from './routes/jabatan.routes';
import bidang from './routes/bidang.routes';

// PROGRAM KERJA, AGENDA, BIDANG PROFESI
import programKerjaRoutes from './routes/programKerja.routes';
import agendaRoutes from './routes/agenda.routes';
import bidangProfesiRoutes from './routes/bidangProfesi.routes';

// GALERI
import albumGaleriRoutes from './routes/albumGaleri.routes';
import mediaGaleriRoutes from './routes/mediaGaleri.routes';

import pageRoutes from './routes/page.routes';
import pageSettingRoutes from './routes/pageSetting.routes';
import settingRoutes from './routes/setting.routes';
import faqRoutes from './routes/faq.routes';
import formPengaduanRoutes from './routes/formPengaduan.routes';



// RBAC
import authRoutes from './routes/auth.routes';
import roleRoutes from './routes/role.routes';
import akunRoutes from './routes/akun.routes';
import anggotaRoutes from './routes/anggota.routes';

import permissionRoutes from './routes/permission.routes';
import uploadRoutes from './routes/upload.routes';
import dashboardRoutes from './routes/dashboard.routes';
import masterRoutes from './routes/master.routes';
import galeriRoutes from './routes/galeri.routes';
import registrasiRoutes from './routes/registrasi.routes';
import masterWilayahRoutes from './routes/masterWilayah.routes';
import ktaRoutes from './routes/kta.routes';
import dpdRoutes from './routes/dpd.routes';
import dpdDpcRoutes from './routes/dpdDpc.routes';

// Routes
app.get('/', (req, res) => {
  res.send('DPP Backend API Running');
});

app.use('/api/v1/roles', roleRoutes);
app.use('/api/v1/akuns', akunRoutes);
app.use('/api/v1/anggotas', anggotaRoutes);
app.use('/api/v1/permissions', permissionRoutes);
app.use('/api/v1/registrasi', registrasiRoutes);
app.use('/api/v1/master-wilayah', masterWilayahRoutes);
app.use('/api/v1/dpd', dpdRoutes);
app.use('/api/v1/dpd-dpc', dpdDpcRoutes);

app.use('/api/v1/news-utama', newsRoutes);
app.use('/api/v1/news-tags', newsTags);
app.use('/api/v1/news-kategori', newsKategori);

app.use('/api/v1/cabang', cabangRoutes);
app.use('/api/v1/sejarah', sejarahRoutes);
app.use('/api/v1/struktur-organisasi', strukturOrganisasiRoutes);
app.use('/api/v1/periode-kepengurusan', periodeKepengurusan);
app.use('/api/v1/jabatan', jabatan);
app.use('/api/v1/bidang', bidang);
app.use('/api/v1/program-kerja', programKerjaRoutes);
app.use('/api/v1/agenda', agendaRoutes);
app.use('/api/v1/bidang-profesi', bidangProfesiRoutes);

app.use('/api/v1/album-galeri', albumGaleriRoutes);
app.use('/api/v1/media-galeri', mediaGaleriRoutes);





app.use('/api/v1/page', pageRoutes);
app.use('/api/v1/page-setting', pageSettingRoutes);
app.use('/api/v1/settings', settingRoutes);
app.use('/api/v1/faq', faqRoutes);
app.use('/api/v1/form-pengaduan', formPengaduanRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/upload', uploadRoutes);
app.use('/api/v1/master', masterRoutes);
app.use('/api/v1/galeri', galeriRoutes);
app.use('/api/v1/kta', ktaRoutes);

// Blokir akses publik ke direktori sensitif (fallback defense-in-depth)
app.use(['/uploads/imports', '/uploads/exports'], (_req, res) => {
  return res.status(404).json({ message: 'Not found' });
});

// Serve uploaded files
app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')));

// Error Handler
app.use(errorHandler);

export default app;
