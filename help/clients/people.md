---
title: People of a company
summary: Add, edit and delete directors, shareholders, secretaries and beneficial owners, and every field the forms need.
keywords: person, people, director, shareholder, secretary, beneficial owner, add person, edit person, delete person, address, id number, nationality, dob, date of birth, occupation, gender, share class, shares, previous names, other directorships
order: 6
---
The people of a company are saved on the client and reused in every case and document.

## Add a person

1. Open the client, the **Company** tab, and press **Add person**.
2. Fill the form. Only the **full name** is required; the more you fill, the fewer gaps in the forms.
3. Press **Save**.

You can also add a person from a wizard without leaving the case: choose **Add a new person** under a person question ([Prepare documents](help:documents/prepare-documents)).

## The fields

| Field | Used for |
|---|---|
| **Full name** | Everything. Written in capitals on forms. |
| **Roles** | Director, Shareholder, Secretary, Beneficial owner, Other. A person can have several. |
| **Gender**, **Date of birth**, **Nationality**, **Occupation** | Form 213a and other appointment forms, and the director blocks of Form 131. Date of birth uses a date picker. |
| **ID / passport number** | Forms and the register |
| **Shares**, **Share class**, **Share value**, **Ownership %** | Shareholding table, annual return, call on shares |
| **Previous names**, **Other directorships** | Appointment forms |
| **Address in parts** | Country, region, district, ward, sub-ward and street are dropdowns that narrow down as you choose: pick the country, then the region, then the district, and so on. Road, house, plot, block, P.O. box, postcode, unsurveyed area and landmark are typed. The forms join them into address lines. |
| **Email, phone** | Contact |

A **surveyed** address uses plot, block and street. An **unsurveyed** area uses the unsurveyed area and landmark fields and replaces the street, plot and block on forms.

The address dropdowns use the Tanzania location list saved with the app, so they work offline. Choosing a ward also fills the **post code** when the list has one. If a person already has an address part that is not in the list, it is kept and can still be selected.

## Edit or delete

Press **Edit** on the person's card. Delete is on the card too and asks for confirmation. A person who appears in generated documents is not affected: documents are not rewritten when you edit.

## What the wizards need

The wizard warns you about missing details before it generates. For Form 213a (appointment) the important ones are date of birth, nationality and the address.

- **Occupation:** if you leave it empty the forms use the office the person holds: **Director** for a director, **Secretary** for a secretary. Type an occupation only when the form should show something else.
- **Nationality:** write the nationality (**Tanzanian**). If you write a country or code (**Tanzania**, **TZ**, **Kenya**) the forms convert it to the nationality. The BRELA import often leaves nationality empty, so check it for each director and secretary.
- **The same person twice:** if a person is saved twice with the same name, the forms treat them as one and use whichever record has the detail.

See also: [The Company tab](help:clients/company-tab), [Duplicate people](help:help/duplicate-client-person).
