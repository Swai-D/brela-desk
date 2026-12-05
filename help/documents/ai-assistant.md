---
title: The AI assistant: what it does and does not do
summary: Where the AI is used, where it is not, privacy and cost.
keywords: ai, assistant, artificial intelligence, openai, claude, key, cost, privacy, smart fill, extract, draft template, no ai, wizards
order: 14
---
## Where AI is used

| Feature | AI? |
|---|---|
| **Prepare documents wizards** | **No by default.** Fixed rules, same result every time; tick **Use the AI** to fill the remaining marks |
| **Import from BRELA** | **No.** Fixed rules |
| Filling an **approved** template | **No by default**; **Use the AI** regenerates it from the whole case |
| Filling a **draft** template or no template | Yes, with the **whole case** (details, checklist, history, comments, company details and documents), the same material as [Ask about this case](help:cases/ask-about-this-case) |
| Filling a **Word template** (official or your own) | Instantly from the details on file; **Use the AI** also fills its yellow marks from the whole case |
| A new yellow `[LABEL]` in an uploaded Word file | Yes: the AI links it to the closest detail already on file, so it fills without a question |
| **Smart fill** from a client's message | Yes |
| Creating a template **from an accepted document** | Yes |
| **Teach the template** | Yes |

## Privacy

ID numbers, phone numbers, emails and dates of birth are never sent. Texts you paste (Smart fill) are sent to the provider named in the dialog; paste only what is needed.

## Cost and control

A Manager chooses the provider, model and limits, and can restrict which roles may use it ([AI settings](help:settings/ai-settings)). Approved templates and wizards cost nothing.

## When the AI is off

You can still do everything except the AI features. Messages: "The AI is not set up yet. A Manager can add an API key in Settings → AI assistant."

> The AI can make mistakes. Always read before saving or signing.
