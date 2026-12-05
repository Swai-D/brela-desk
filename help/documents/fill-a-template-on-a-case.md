---
title: Fill a template on a case (the robot icon)
summary: Prepare one document for a checklist item: choose a template, fill the gaps, save as Word, teach.
keywords: prepare a document, robot icon, fill template, checklist item, gaps, fill the gaps, save to case as word, remember, no ai used, extra instructions, teach, approved, instant, case context, whole case, ai
order: 13
---
This is for one document at a time (the wizards make several at once).

> **Official forms, resolutions and your own Word templates use the wizard.** When you choose an official template (Forms 131, 213a, 213b, 57a, 57b and the resolutions and notices) or a template made from your own Word file, **Prepare** changes to **Answer the questions** and opens the matching wizard of [Prepare documents](help:documents/prepare-documents). You get exactly the same document wherever you start. Tick **Use the AI to fill this template from the case** to skip the wizard and let the AI fill the original file instead.

## Steps

1. On a case, press the **robot icon** on a checklist item, or **Prepare a document** above the list.
2. Choose the **Template** (items suggest one from its match words). Name the **Document name**.
3. Press **Prepare** (**Answer the questions** for an official template).
   - **Approved** template: **No AI used**, filled instantly.
   - **Draft** template: the AI prepares it using the template as the format guide.
   - **Word template** (official or your own): filled instantly from the details on file.
   - Tick **Use the AI to fill this template from the case** to let the AI fill even an approved, official or own Word template from the whole case. For a Word template it skips the wizard and fills your original file directly.
4. In **Fill the gaps**, type the missing details. Tick **Remember these on this case** so next time they are filled automatically.
5. Read the text carefully ("the AI can make mistakes") and edit it.
6. Press **Save to case as Word (.docx)**. The file is attached to the item, which is ticked when no gaps remain. A PDF copy is saved next to it, and the message shows **Download Word** and **Download PDF**.
7. Optional: **Teach the template from my corrected version** ([Versions](help:documents/template-versions-and-approval)).

## When a document is made by a wizard

If a template is made by a wizard, the window closes and the wizard opens at once. If a document still needs answers (for example a required question was never answered), a dialog says which wizard it is and lists what is missing. Press **Open <wizard name>** to go straight there, or **Not now** to stay on the case. You never have to look for the wizard yourself.

## What the AI knows

When the AI prepares a document (a draft template or no template), it reads the **whole case**, the same material as [Ask about this case](help:cases/ask-about-this-case): the case details, the checklist, the history (including what BRELA asked to correct), the comments, the company details and people, and the text of the case's and the company's documents. It uses them to fill the form, not only the company fields, so the wording follows the real case.

The **FACTS** on file stay the source of names, numbers and dates. After the document is made, a second AI pass reads the whole case again and fills any yellow `[[gap]]` or `[LABEL]` it can find there, even when the field was written under another name. Anything the material does not contain stays as a yellow gap for a person to fill. The AI never invents a detail.

## Privacy

ID numbers, phone numbers, emails and dates of birth are **never sent to the AI**; they are filled on the server.

## Extra instructions

The box **Extra instructions** accepts a note for the AI, for example "Use the Swahili version of the headings".

## Problems

| Message | Fix |
|---|---|
| "Choose a template to fill" | Pick a template |
| "Your role is not allowed to use the AI" | Ask a Manager ([AI settings](help:settings/ai-settings)) |
| "Could not fill this Word template: …" | See [Template not filling](help:help/template-not-filling) |

See also: [AI assistant](help:documents/ai-assistant), [Prepare documents](help:documents/prepare-documents).
