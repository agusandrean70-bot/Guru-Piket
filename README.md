# Guru Piket Online — Apps Script (database) + GitHub + Vercel (publish)

```
Browser ──► Vercel (public/index.html)
              └─► /api/gas  (api/gas.js, menyimpan secret)
                    └─► Google Apps Script (appsscript/Code.gs)
                          └─► Google Sheets (DATA_GURU, JADWAL_MENGAJAR, KEHADIRAN, LOG_AKTIVITAS)
```

## 1. Apps Script (backend + database)
1. Buka project Apps Script. Tempel `appsscript/Code.gs` ke **Code.gs**. File **Data.gs** (data awal guru/jadwal) tetap dipakai apa adanya.
2. **Project Settings → Script Properties → Add**: `API_SHARED_SECRET` = teks acak panjang (contoh 32+ karakter). Simpan.
3. Jalankan `setupDatabase()` sekali (hanya bila sheet masih kosong).
4. **Deploy → New deployment → Web app**: Execute as **Me**, Who has access **Anyone**. Salin URL yang berakhiran `/exec`.
   Update berikutnya: **Deploy → Manage deployments → pensil → New version** (URL tidak berubah).

## 2. GitHub
Upload seluruh isi folder ini ke repo (struktur: `public/`, `api/`, `appsscript/`, `package.json`).

## 3. Vercel
1. **Add New → Project → Import** repo GitHub tadi. Framework Preset: **Other**. Build command & output dikosongkan.
2. **Settings → Environment Variables** (Production + Preview):
   - `GAS_URL` = URL `/exec` dari langkah 1
   - `API_SHARED_SECRET` = isi yang SAMA dengan di Script Properties
   - `APP_PIN` = (opsional) PIN yang harus diketik guru piket saat pertama membuka aplikasi
3. Deploy. Setiap `git push` ke branch utama otomatis ter-publish.

## Update rutin
| Yang berubah | Dilakukan di |
|---|---|
| Data guru / jadwal | Langsung di Google Sheets (`DATA_GURU`, `JADWAL_MENGAJAR`) |
| Logika backend (`Code.gs`) | Apps Script → New version (dan salin ke `appsscript/Code.gs` di GitHub sebagai arsip) |
| Tampilan / frontend | Edit `public/index.html` → commit & push → Vercel otomatis deploy |

Catatan: data guru/jadwal di-cache 6 jam di Apps Script. Jangan jalankan `refreshSourceSheets()` setelah mengedit sheet manual, karena akan menimpanya dengan Data.gs.
