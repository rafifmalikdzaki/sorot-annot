---
name: sorot-quality-audit
description: Inspect Sorot agreement summaries, random agreementSet sampling rules, and post-round quality metrics safely.
---

# Sorot Quality Audit

Use this skill when reviewing inter-annotator agreement, Wilson intervals for hidden test questions, or Kappa reporting for thesis chapters.

## Rules
- Call `get_agreement_summary` only after a round is closed with at least 20 paired items.
- Never include hidden test questions or training examples inside Kappa calculations.
- Clearly distinguish active-learning uncertainty ordering from the fixed pre-randomized agreement set.
