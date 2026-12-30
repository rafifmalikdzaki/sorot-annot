# sorot-convert

Pengubah format untuk Sorot, dua arah. Satu bentuk data di tengah, jadi format baru cukup ditambah sekali.

- `images.py`: 39 format gambar lewat [Datumaro](https://github.com/open-edge-platform/datumaro), termasuk semua yang ada di README Datumaro.
- `others.py`: 24 format teks, suara, sinyal, dan medis. Tidak ada satu alat seperti Datumaro untuk ini, jadi tiap format memakai pustaka dari bidangnya.
- `convert.py`: perintah `formats`, `check`, `export`, dan `import`.

    pip install -r requirements.txt
    python convert.py check project.json voc_detection
    python convert.py export project.json voc_detection hasil --media gambar
    python convert.py import folder-coco project.json

`check` memberi tahu apa yang hilang atau berubah sebelum file dibuat.

## Tes

    python test_images.py    # 39 dari 39
    python test_others.py    # 24 dari 24

Tiap format ditulis lalu dibaca balik. Gambar dibaca balik dengan Datumaro juga, jadi kesalahan yang sama di kedua arah bisa lolos. Belum dites dengan dataset asli berukuran besar atau dengan melatih model.

## Yang perlu diketahui

- TF Detection API butuh TensorFlow. Tanpa itu Datumaro menyembunyikan formatnya.
- VOC action dan layout hanya untuk satu label orang.
- MNIST hanya menerima label 0 sampai 9. CIFAR dan MNIST memperkecil gambar.
- Folder KITTI detection dari luar sering tidak memuat daftar label. Kami menulis `dataset_meta.json` supaya train dan val memakai urutan yang sama.
- Format `coco` gabungan milik Datumaro kehilangan label gambar kalau caption ikut disimpan. Pakai `coco_labels` untuk label gambar.
- BioC di sini menghitung posisi per karakter. Sebagian pembaca lama menghitung per byte; di `bconv`, pakai `byte_offsets=False`.
- DICOM SEG butuh irisan DICOM asli. Identitas pasien ikut dari sana, jadi hapus dulu identitasnya.
