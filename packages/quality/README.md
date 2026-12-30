# sorot-quality

Aturan latihan, soal uji, urutan sampel, dan pelajaran untuk Sorot. Tanpa dependensi, butuh Node 22 ke atas.

```
node --test
```

| Fungsi | Gunanya |
| --- | --- |
| `grade` | Menilai choice, scale, highlight, dan box. Jenis lain ditolak |
| `trainResult` | Lulus atau ulangi. Minimal 5 contoh, batas 80% |
| `plant`, `forBrowser` | Menyisipkan soal uji, lalu membuang tandanya sebelum dikirim |
| `watch` | Rentang 95%. Hanya memberi saran, tidak mengeluarkan orang |
| `bayes`, `doubt`, `order` | Mengurutkan sampel dari yang paling ragu |
| `agreementSet` | Kelompok acak untuk menghitung Kappa |
| `readLesson`, `startLesson`, `advance` | Memeriksa dan menjalankan pelajaran |

Jalankan `plant` di server, dan kirim hanya hasil `forBrowser`. Kalau tidak, letak soal uji bisa terbaca di browser.

Belum tersambung ke sorot-server, dan belum dicoba dengan annotator sungguhan.

---

Rules for training, hidden test questions, sample order and lessons in Sorot. No dependencies, Node 22 or later.
Run `plant` on the server and send only what `forBrowser` returns. Not wired into sorot-server yet, and not
tried with real annotators.
