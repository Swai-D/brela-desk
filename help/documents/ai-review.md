---
title: AI review of templates and documents
summary: What the AI does when a document still has yellow marks, how it fixes the template for next time, and when it stays out.
keywords: ai review, ai supervisor, supervisor, yellow marks, yellow, still yellow, fix template, teach template, learn, test on a case, template keeps coming out yellow, updated template, changed wording, new labels, label map, remaining, for a person, stays out
order: 9
---
The AI watches over your Word templates. It steps in only when a document would come out with yellow marks, fixes them, and then fixes the template so the next document does not need it.

## When it steps in

1. The app fills the Word file first, from the Company, the case and your wizard answers ([How document filling works](help:documents/how-document-filling-works)).
2. If **nothing** is yellow, the AI is **not called**.
3. If something is yellow, the AI does three things before the document comes out:
   - **Links labels to details the Company already holds.** A label such as `[WHAT THE COMPANY SELLS]` is linked to the saved business activity.
   - **Finds the rest in the whole case**: case details, checklist, history, comments, company details and documents (the same material as [Ask about this case](help:cases/ask-about-this-case)).
   - **Checks the result.** Whatever is still yellow is listed as **Still for a person**.
4. It never invents a detail. A detail that is nowhere in the case stays yellow.

## How it fixes the template

| It found | What changes in the template |
|---|---|
| A label that means a saved company detail | The link is remembered. Next time the label fills by itself and the AI is not asked about it. |
| A detail that lives only in the case (for example an engagement fee) | A question is added to the template's wizard, so it is asked next time instead of being left yellow. |
| Nothing | The label stays yellow and is listed for a person. |

This applies to your own Word files made with **From my Word file**. The official BRELA forms are filled by their own wizards; for them the AI fills the document but does not change anything.

## Test a template when you upload it

On **Templates → Add from a file → From my Word file**, enter a **Test on a case** code (for example `BR-0012`). The AI fills your file once with that case, fixes any yellow mark and teaches the template before anyone uses it. Nothing is saved on the case. Leave the box empty to skip the test.

## What you see

After **Prepare** or **Generate** a box called **AI review** says what the AI found, linked or added, and lists anything **Still for a person**. A Manager can see the last review of a template in its details.

## If a label still comes out yellow

| You see | Fix |
|---|---|
| **Still for a person** lists a label | The detail is not in the case. Add it under **Details for documents** or on the **Company** tab, then prepare again. |
| Nothing is reported but a mark is yellow | The yellow was applied with **Shading**, not **Text Highlight Color**. Re-apply it in Word ([From my Word file](help:documents/template-from-word-file)). |
| The AI did not step in | The AI is not set up, or your role may not use it. A Manager can change this in **Settings → AI assistant**. |

See also: [Template fields and syntax](help:documents/template-fields-syntax), [Wrong company data](help:help/wrong-company-data).
