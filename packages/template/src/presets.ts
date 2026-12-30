import type { ProjectTemplate } from "./schema.js";

export const BUILTIN_TEMPLATE_IDS = [
  "sentiment",
  "highlight",
  "text_pair",
  "caption",
  "vqa",
  "compare",
  "object_boxes",
  "ocr",
  "doc_fields",
  "translation",
  "summarization",
  "reading_qa",
  "conversation",
  "instruction",
  "keypoints",
  "mask",
  "pdf_doc",
  "label_tree",
  "audio_transcript",
  "video_tracks",
  "signal",
  "medical_slices",
  "point_cloud"
] as const;

export type BuiltinTemplateId = (typeof BUILTIN_TEMPLATE_IDS)[number];
export type TemplateLocale = "id" | "en";

const L = (locale: TemplateLocale, idText: string, enText: string): string =>
  locale === "id" ? idText : enText;

export function instantiateTemplate(
  id: BuiltinTemplateId,
  locale: TemplateLocale = "id"
): ProjectTemplate {
  const baseTeam = { perItem: 2, blind: true };
  const baseTheme = { accent: "#FFE94D" };

  switch (id) {
    case "sentiment":
      return {
        sorot: 1,
        name: L(locale, "Analisis Sentimen", "Sentiment Analysis"),
        description: L(locale, "Klasifikasi sentimen satu teks.", "Classify sentiment of a single text."),
        guideline: L(locale, "Pilih sentimen utama yang paling mewakili teks.", "Pick the main sentiment expressed in the text."),
        content: ["text"],
        answers: [
          {
            id: "sentiment",
            name: L(locale, "Sentimen", "Sentiment"),
            type: "choice",
            required: true,
            options: [
              { id: "positif", name: L(locale, "Positif", "Positive"), color: "#B8F28A" },
              { id: "netral", name: L(locale, "Netral", "Neutral"), color: "#7FD0FF" },
              { id: "negatif", name: L(locale, "Negatif", "Negative"), color: "#FF9DB8" }
            ]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "highlight":
      return {
        sorot: 1,
        name: L(locale, "Sorot Kata & Entitas", "Span & Entity Highlight"),
        description: L(locale, "Tandai entitas dan relasi antar entitas di teks.", "Highlight entities and relations in text."),
        guideline: L(locale, "Sorot batas kata paling tepat lalu pilih label.", "Highlight exact word spans and pick a label."),
        content: ["text"],
        answers: [
          {
            id: "entities",
            name: L(locale, "Entitas", "Entities"),
            type: "highlight",
            options: [
              { id: "PER", name: L(locale, "Orang", "Person"), color: "#B8F28A" },
              { id: "ORG", name: L(locale, "Organisasi", "Organization"), color: "#7FD0FF" },
              { id: "LOC", name: L(locale, "Lokasi", "Location"), color: "#FF9DB8" }
            ]
          },
          {
            id: "relations",
            name: L(locale, "Relasi", "Relations"),
            type: "relation",
            from: "entities",
            options: [L(locale, "bekerja_di", "works_at"), L(locale, "berlokasi_di", "located_in")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "text_pair":
      return {
        sorot: 1,
        name: L(locale, "Pasangan Teks", "Text Pair"),
        description: L(locale, "Bandingkan dua teks untuk hubungan dan kemiripan.", "Compare two texts for relation and similarity."),
        guideline: L(locale, "Nilai hubungan dan skala kemiripan 1 sampai 5.", "Rate the relation and 1-5 similarity score."),
        content: ["text", "text_b"],
        answers: [
          {
            id: "relation",
            name: L(locale, "Hubungan", "Relation"),
            type: "choice",
            required: true,
            options: [
              L(locale, "mendukung", "entailment"),
              L(locale, "netral", "neutral"),
              L(locale, "bertentangan", "contradiction")
            ]
          },
          {
            id: "similarity",
            name: L(locale, "Kemiripan", "Similarity"),
            type: "scale",
            min: 1,
            max: 5,
            required: true
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "caption":
      return {
        sorot: 1,
        name: L(locale, "Caption Gambar", "Image Captioning"),
        description: L(locale, "Tulis keterangan gambar yang terhubung ke area gambar.", "Write grounded image captions."),
        guideline: L(locale, "Deskripsikan hanya yang terlihat di gambar tanpa menebak.", "Describe only what is visible in the image."),
        content: ["image"],
        answers: [
          {
            id: "caption",
            name: L(locale, "Caption", "Caption"),
            type: "caption",
            required: true,
            minWords: 5,
            maxWords: 60
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "vqa":
      return {
        sorot: 1,
        name: L(locale, "Tanya Jawab Gambar", "Visual QA"),
        description: L(locale, "Buat pertanyaan, jawaban, dan bukti area gambar.", "Write questions, answers, and visual evidence."),
        guideline: L(locale, "Tandai area bukti atau pilih tidak bisa dijawab dari gambar.", "Mark evidence region or mark unanswerable."),
        content: ["image", "question"],
        answers: [
          { id: "vqa", name: L(locale, "Tanya Jawab", "Q&A"), type: "qa", required: true }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "compare":
      return {
        sorot: 1,
        name: L(locale, "Banding Jawaban Model", "Response Preference"),
        description: L(locale, "Pilih jawaban lebih baik di antara dua keluaran model.", "Choose the better model response."),
        guideline: L(locale, "Bandingkan ketepatan dan kejelasan tanpa melihat nama model.", "Compare accuracy and clarity blindly."),
        content: ["instruction", "responses"],
        answers: [
          { id: "prefer", name: L(locale, "Pilihan", "Preference"), type: "compare", required: true }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "object_boxes":
      return {
        sorot: 1,
        name: L(locale, "Kotak Objek", "Object Detection"),
        description: L(locale, "Tandai objek dengan kotak, kotak miring, atau poligon.", "Annotate objects with boxes or polygons."),
        guideline: L(locale, "Rapatkan sudut kotak ke tepi objek.", "Tightly fit box corners to object boundaries."),
        content: ["image"],
        answers: [
          {
            id: "boxes",
            name: L(locale, "Objek", "Objects"),
            type: "box",
            options: [
              { id: "orang", name: L(locale, "Orang", "Person"), color: "#B8F28A" },
              { id: "kendaraan", name: L(locale, "Kendaraan", "Vehicle"), color: "#7FD0FF" }
            ]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "ocr":
      return {
        sorot: 1,
        name: L(locale, "Baca Tulisan (OCR)", "OCR Transcription"),
        description: L(locale, "Kotaki tulisan dan ketik persis sesuai gambar.", "Draw text regions and transcribe verbatim."),
        guideline: L(locale, "Tandai tak terbaca bila tulisan buram; jangan menebak.", "Mark unreadable if blurred; do not guess."),
        content: ["image"],
        answers: [
          {
            id: "ocr",
            name: L(locale, "Tulisan", "Text Regions"),
            type: "transcribe",
            options: [L(locale, "baris", "line"), L(locale, "judul", "heading")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "doc_fields":
      return {
        sorot: 1,
        name: L(locale, "Isian Dokumen", "Document Fields"),
        description: L(locale, "Ekstrak pasangan nama isian dan nilai pada dokumen.", "Extract key-value fields from documents."),
        guideline: L(locale, "Hubungkan tiap nama isian ke kotak nilainya.", "Link each field name to its value box."),
        content: ["image"],
        answers: [
          {
            id: "fields",
            name: L(locale, "Isian", "Fields"),
            type: "fields",
            options: [L(locale, "tanggal", "date"), L(locale, "total", "total")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "translation":
      return {
        sorot: 1,
        name: L(locale, "Terjemahan", "Translation"),
        description: L(locale, "Terjemahkan teks sumber dengan menjaga angka dan nama.", "Translate source text preserving numbers and names."),
        guideline: L(locale, "Pastikan makna, angka, dan nama diri tetap konsisten.", "Preserve meaning, numbers, and proper nouns."),
        content: ["text", "draft"],
        answers: [
          { id: "translation", name: L(locale, "Terjemahan", "Translation"), type: "write", required: true }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "summarization":
      return {
        sorot: 1,
        name: L(locale, "Ringkasan", "Summarization"),
        description: L(locale, "Ringkas teks panjang menjadi poin inti.", "Summarize source text concisely."),
        guideline: L(locale, "Tulis ringkasan singkat sesuai batas kata.", "Keep the summary within the word limits."),
        content: ["text", "draft"],
        answers: [
          {
            id: "summary",
            name: L(locale, "Ringkasan", "Summary"),
            type: "write",
            required: true,
            minWords: 10,
            maxWords: 120
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "reading_qa":
      return {
        sorot: 1,
        name: L(locale, "Tanya Jawab Bacaan", "Reading Comprehension QA"),
        description: L(locale, "Tulis pertanyaan dan sorot bukti jawaban di bacaan.", "Create Q&A pairs with highlighted text evidence."),
        guideline: L(locale, "Sorot bukti langsung di bacaan atau tandai tidak ada di bacaan.", "Highlight exact evidence or mark unanswerable."),
        content: ["text"],
        answers: [
          { id: "qa", name: L(locale, "Tanya Jawab", "Q&A"), type: "qa", required: true }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "conversation":
      return {
        sorot: 1,
        name: L(locale, "Percakapan", "Conversation"),
        description: L(locale, "Beri label tiap giliran pesan dan tulis balasan lanjutan.", "Label each message turn and write the next reply."),
        guideline: L(locale, "Nilai setiap pesan tanpa mengubah riwayat percakapan.", "Label turns without altering message history."),
        content: ["messages"],
        answers: [
          {
            id: "turns",
            name: L(locale, "Label Pesan", "Turn Labels"),
            type: "turns",
            options: [L(locale, "membantu", "helpful"), L(locale, "keliru", "incorrect")]
          },
          { id: "reply", name: L(locale, "Balasan", "Next Reply"), type: "write" }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "instruction":
      return {
        sorot: 1,
        name: L(locale, "Contoh Instruksi", "Instruction Following"),
        description: L(locale, "Tulis atau perbaiki jawaban untuk suatu perintah.", "Write or edit responses to an instruction."),
        guideline: L(locale, "Ikuti seluruh syarat pada instruksi dengan jelas.", "Follow all constraints in the instruction."),
        content: ["instruction", "draft"],
        answers: [
          { id: "response", name: L(locale, "Jawaban", "Response"), type: "write", required: true }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "keypoints":
      return {
        sorot: 1,
        name: L(locale, "Titik Pose", "Pose Keypoints"),
        description: L(locale, "Tandai titik sendi tubuh dan status keterlihatannya.", "Annotate body keypoints and visibility."),
        guideline: L(locale, "Kiri dan kanan selalu mengikuti tubuh orang di gambar.", "Left and right follow the subject's own body."),
        content: ["image"],
        answers: [
          {
            id: "pose",
            name: L(locale, "Pose", "Pose"),
            type: "keypoints",
            options: [L(locale, "orang", "person")],
            points: ["nose", "left_shoulder", "right_shoulder", "left_hip", "right_hip"],
            edges: [
              ["left_shoulder", "right_shoulder"],
              ["left_shoulder", "left_hip"],
              ["right_shoulder", "right_hip"]
            ],
            flip: [
              ["left_shoulder", "right_shoulder"],
              ["left_hip", "right_hip"]
            ]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "mask":
      return {
        sorot: 1,
        name: L(locale, "Kuas Area", "Segmentation Mask"),
        description: L(locale, "Warnai area piksel tiap kelas pada gambar.", "Paint pixel-level segmentation masks."),
        guideline: L(locale, "Buang bercak kecil yang tidak disengaja sebelum kirim.", "Clean stray specks before submitting."),
        content: ["image"],
        answers: [
          {
            id: "mask",
            name: L(locale, "Area", "Mask"),
            type: "mask",
            options: [
              { id: "objek", name: L(locale, "Objek", "Object"), color: "#B8F28A" }
            ]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "pdf_doc":
      return {
        sorot: 1,
        name: L(locale, "Dokumen PDF", "PDF Document"),
        description: L(locale, "Tandai teks atau area tata letak di halaman PDF.", "Annotate text spans or layout regions on PDF pages."),
        guideline: L(locale, "Tandai judul, tabel, keterangan, dan paragraf per halaman.", "Label headings, tables, captions, and paragraphs."),
        content: ["pdf"],
        answers: [
          {
            id: "pages",
            name: L(locale, "Bagian PDF", "PDF Regions"),
            type: "pages",
            options: [
              L(locale, "judul", "heading"),
              L(locale, "tabel", "table"),
              L(locale, "paragraf", "paragraph")
            ]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "label_tree":
      return {
        sorot: 1,
        name: L(locale, "Label Bertingkat", "Hierarchical Labels"),
        description: L(locale, "Pilih kategori dari tingkat umum ke khusus.", "Select categories from general to specific."),
        guideline: L(locale, "Boleh berhenti di tingkat atas bila ragu.", "You may stop at a parent level if unsure."),
        content: ["text"],
        answers: [
          {
            id: "taxonomy",
            name: L(locale, "Kategori", "Category"),
            type: "tree",
            required: true,
            options: [
              {
                id: "akademik",
                name: L(locale, "Akademik", "Academic"),
                children: [
                  { id: "kuliah", name: L(locale, "Perkuliahan", "Lectures") },
                  { id: "skripsi", name: L(locale, "Skripsi", "Thesis") }
                ]
              },
              {
                id: "fasilitas",
                name: L(locale, "Fasilitas", "Facilities"),
                children: [
                  { id: "wifi", name: L(locale, "Wifi", "Wi-Fi") },
                  { id: "ruang", name: L(locale, "Ruang Kelas", "Classroom") }
                ]
              }
            ]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "audio_transcript":
      return {
        sorot: 1,
        name: L(locale, "Transkrip Suara", "Audio Transcription"),
        description: L(locale, "Tandai segmen waktu, pembicara, dan transkrip.", "Mark time segments, speakers, and transcripts."),
        guideline: L(locale, "Segmen boleh tumpang tindih saat dua orang bicara bersamaan.", "Overlapping segments are allowed for simultaneous speech."),
        content: ["audio"],
        answers: [
          {
            id: "segments",
            name: L(locale, "Segmen Suara", "Speech Segments"),
            type: "segments",
            speakers: ["S1", "S2"],
            text: true
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "video_tracks":
      return {
        sorot: 1,
        name: L(locale, "Objek di Video", "Video Object Tracking"),
        description: L(locale, "Lacak kotak objek di frame kunci video.", "Track object boxes across video keyframes."),
        guideline: L(locale, "Gunakan tombol hilang saat objek keluar dari layar.", "Mark off-screen ranges when objects disappear."),
        content: ["video"],
        answers: [
          {
            id: "tracks",
            name: L(locale, "Jejak Objek", "Object Tracks"),
            type: "tracks",
            options: [L(locale, "orang", "person"), L(locale, "mobil", "car")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "signal":
      return {
        sorot: 1,
        name: L(locale, "Sinyal Multi-Kanal", "Multi-Channel Signal"),
        description: L(locale, "Tandai rentang dan titik kejadian pada sinyal.", "Annotate intervals and point events on signals."),
        guideline: L(locale, "Tempelkan titik kejadian ke puncak terdekat.", "Snap point events to the nearest peak."),
        content: ["signal"],
        answers: [
          {
            id: "events",
            name: L(locale, "Kejadian", "Events"),
            type: "events",
            options: [L(locale, "puncak", "peak"), L(locale, "artefak", "artifact")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "medical_slices":
      return {
        sorot: 1,
        name: L(locale, "Irisan Medis (Penelitian)", "Medical Slices (Research)"),
        description: L(locale, "Gambar kontur pada irisan kunci volume medis. Hanya untuk penelitian.", "Draw contours on medical volume slices. Research use only."),
        guideline: L(locale, "Alat penelitian, bukan untuk diagnosis klinis.", "Research tool only, not for clinical diagnosis."),
        content: ["volume"],
        answers: [
          {
            id: "contours",
            name: L(locale, "Kontur", "Contours"),
            type: "contours",
            options: [L(locale, "wilayah_minat", "roi")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };

    case "point_cloud":
      return {
        sorot: 1,
        name: L(locale, "Titik 3D", "3D Point Cloud"),
        description: L(locale, "Tandai balok 3D pada awan titik.", "Annotate 3D cuboids in point clouds."),
        guideline: L(locale, "Atur pusat, ukuran dalam meter, dan arah hadap (yaw).", "Set center, meter dimensions, and yaw angle."),
        content: ["cloud"],
        answers: [
          {
            id: "cuboids",
            name: L(locale, "Balok 3D", "3D Cuboids"),
            type: "cuboids",
            options: [L(locale, "mobil", "car"), L(locale, "pejalan_kaki", "pedestrian")]
          }
        ],
        tags: [],
        team: baseTeam,
        theme: baseTheme
      };
  }
}
