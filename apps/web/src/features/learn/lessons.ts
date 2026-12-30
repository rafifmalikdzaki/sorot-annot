import type { Lesson } from "@sorot/quality";

export interface BilingualLesson {
  id: string;
  role: "annotator" | "reviewer" | "organizer";
  minutes: number;
  idLesson: Lesson;
  enLesson: Lesson;
}

export const BILINGUAL_LESSONS: BilingualLesson[] = [
  {
    id: "sorot-kata",
    role: "annotator",
    minutes: 3,
    idLesson: {
      lesson: 1,
      id: "sorot-kata",
      role: "annotator",
      title: "Kenali Sorot",
      minutes: 3,
      steps: [
        {
          target: "pens",
          say: "Kalimat ini punya keluhan. Ambil stabilo Negatif dulu.",
          show: { pen: "Negatif" },
          wait: { event: "pen.pick", is: { label: "Negatif" } },
          hints: [{ when: { label: "Positif" }, say: "Itu Positif. Pilih merah muda (Negatif)." }]
        },
        {
          target: "text",
          say: "Sorot keluhannya: klik kata wifi, lalu klik kata putus.",
          show: { from: 4, to: 9 },
          wait: { event: "span.make", is: { from: 4, to: 9 } },
          hints: [{ when: { from: 3 }, say: "Kata tapi hanya penghubung. Mulai dari wifi." }]
        },
        {
          target: "send",
          say: "Pas. Kirim jawabanmu; jawaban Bima tetap tertutup dulu.",
          show: { button: "send" },
          wait: { event: "answer.send" }
        },
        {
          target: "review",
          say: "Sekarang kamu jadi reviewer. Pilih batas sorotan yang lebih pas.",
          show: { pick: 0 },
          wait: { event: "decision.make" }
        }
      ]
    },
    enLesson: {
      lesson: 1,
      id: "sorot-kata",
      role: "annotator",
      title: "Get to know Sorot",
      minutes: 3,
      steps: [
        {
          target: "pens",
          say: "This sentence has a complaint. Pick the Negative highlighter first.",
          show: { pen: "Negatif" },
          wait: { event: "pen.pick", is: { label: "Negatif" } },
          hints: [{ when: { label: "Positif" }, say: "That is Positive. Pick pink (Negative)." }]
        },
        {
          target: "text",
          say: "Highlight the complaint: click wifi, then click putus.",
          show: { from: 4, to: 9 },
          wait: { event: "span.make", is: { from: 4, to: 9 } },
          hints: [{ when: { from: 3 }, say: "The word tapi is only a conjunction. Start at wifi." }]
        },
        {
          target: "send",
          say: "Nice. Send your answer; Bima's answer stays hidden first.",
          show: { button: "send" },
          wait: { event: "answer.send" }
        },
        {
          target: "review",
          say: "Now act as a reviewer. Pick the cleaner span boundary.",
          show: { pick: 0 },
          wait: { event: "decision.make" }
        }
      ]
    }
  },
  {
    id: "baca-tinta",
    role: "reviewer",
    minutes: 2,
    idLesson: {
      lesson: 1,
      id: "baca-tinta",
      role: "reviewer",
      title: "Baca tinta yang belang",
      minutes: 2,
      steps: [
        {
          target: "overlap",
          say: "Tinta belang berarti beda label; garis putus-putus berarti beda batas.",
          wait: { event: "seen" }
        }
      ]
    },
    enLesson: {
      lesson: 1,
      id: "baca-tinta",
      role: "reviewer",
      title: "Read overlapping ink",
      minutes: 2,
      steps: [
        {
          target: "overlap",
          say: "Striped ink means a label conflict; dashed border means a boundary conflict.",
          wait: { event: "seen" }
        }
      ]
    }
  },
  {
    id: "cek-kappa",
    role: "organizer",
    minutes: 2,
    idLesson: {
      lesson: 1,
      id: "cek-kappa",
      role: "organizer",
      title: "Pahami kelompok acak Kappa",
      minutes: 2,
      steps: [
        {
          target: "kappa",
          say: "Kappa hanya dihitung dari kelompok sampel yang diundi acak sebelum project mulai.",
          wait: { event: "seen" }
        }
      ]
    },
    enLesson: {
      lesson: 1,
      id: "cek-kappa",
      role: "organizer",
      title: "Understand random Kappa sets",
      minutes: 2,
      steps: [
        {
          target: "kappa",
          say: "Kappa is only computed on a random set drawn before the project begins.",
          wait: { event: "seen" }
        }
      ]
    }
  }
];
