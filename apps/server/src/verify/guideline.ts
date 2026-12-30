/** Starting guideline; organizers can edit it under Settings > Guideline. */
export const PII_GUIDELINE = `Baca kalimat, lalu periksa setiap bagian yang ditandai. Semua data di sini sintetis.

SAMARKAN (mask): data yang menunjuk ke satu orang atau pelanggan, termasuk nomor pesanan, resi, atau faktur miliknya, walau tanpa awalan.
BIARKAN (retain): nomor layanan umum, kode formulir publik, kode produk, jumlah uang, tanggal umum, dan tokoh publik dalam peran publiknya.

- Batas harus pas: tanpa spasi, tanda kutip, atau titik di ujung.
- Pilih label yang paling cocok dengan isi dan konteksnya.
- "Kalimat benar?" berarti bahasanya wajar dan isinya masuk akal. Gaya santai atau campur bahasa daerah tetap benar.
- Kalau ragu, tulis alasannya di komentar.

---

Read the sentence, then check every marked part. All data here is synthetic.

MASK: anything pointing to one person or customer, including their own order, tracking or invoice number, even without a prefix.
KEEP VISIBLE (retain): public service numbers, public form codes, product codes, amounts, general dates and public figures in their public role.

- Boundaries must be exact: no surrounding spaces, quotes or full stops.
- Pick the label that best fits the value and its context.
- "Sentence correct?" means it reads naturally and makes sense. Casual or mixed regional language is fine.
- If unsure, explain why in a comment.
`;
