# Mailwoman Commercial License Agreement

> **Template notice.** This document is a reference template of the commercial terms. It is not
> self-executing and grants no rights on its own. A commercial license takes effect only when a
> specific agreement (order form or equivalent) is executed in writing between the parties.

This Commercial License Agreement ("Agreement") governs the use of Mailwoman under a paid, non-copyleft license option offered by Sister Software.

This Agreement is an alternative to the AGPL-3.0-only license. If you do not accept this Agreement, you may use Mailwoman only under the terms of AGPL-3.0-only.

---

## 1. Parties

Licensor: Nirrius LLC (d/b/a Sister Software)
Contact: hello@sister.software

Licensee: The individual or legal entity obtaining rights under this Agreement.

---

## 2. Grant of Rights

Upon payment of applicable fees and subject to this Agreement, Licensor grants Licensee a worldwide, non-exclusive, non-transferable, non-sublicensable license to:

- Use Mailwoman internally
- Modify Mailwoman for internal use
- Incorporate Mailwoman into proprietary software products
- Deploy Mailwoman in SaaS or hosted services without AGPL copyleft obligations

This grant covers only the code and model artifacts that Licensor has authority to license: those authored by Teffen Ellis, and contributions licensed to Teffen Ellis under the contributor terms in `CONTRIBUTING.md`, which Licensor licenses with her permission. It does not extend to third-party components bundled with Mailwoman (including libpostal dictionaries, Google libaddressinput metadata, and Who's On First reference data), which remain governed by their own licenses. Any attribution, share-alike, or other obligations attaching to those third-party components continue to apply and are not waived or relicensed by this Agreement. See `THIRD_PARTY_NOTICES.md`.

### 2a. The commercial training stack is excluded

This Agreement grants no right to use the Mailwoman training stack, and no right to use a model it produces, outside
AGPL-3.0-only. The training stack is the trainer (`packages/trainer`), the training launcher and its managed training
service, the training configurations and corpus recipes, and the model export, quantization and embedding tools,
whether used to train a model from scratch, to fine-tune or continue training a pretrained model, or to export the
result. Commercial use of the training stack and of the models it produces is granted only by a separate written
training agreement with Licensor.

Licensee may still use the training stack under AGPL-3.0-only. A model Licensee trains or fine-tunes that way, and
that qualifies as a covered work, is governed by AGPL-3.0-only; this Agreement doesn't release it from AGPL
obligations, during or after the term.

---

## 3. Restrictions

Licensee may NOT:

- Redistribute Mailwoman as a standalone product or library
- Resell Mailwoman in source or binary form
- Remove copyright or licensing notices
- Sublicense Mailwoman to third parties
- Claim ownership over Mailwoman itself

---

## 4. Attribution

Attribution to Licensor or to Teffen Ellis is not required in end-user-facing software unless mutually agreed in writing.

This waiver is limited to the attribution owed to Licensor and to Teffen Ellis. It does not reach the attribution required by any third-party
component distributed with Mailwoman. Those obligations are described in Section 2 and continue to apply, and Licensor
has no power to waive them.

---

## 4a. Third-Party Datasets

This Agreement grants rights only in software, models, and other materials that Licensor has authority to license under
this Agreement. It does not grant or sublicense rights in third-party datasets distributed or made available for
download through Mailwoman, including the reference databases `mailwoman data pull` fetches.

Each third-party dataset remains subject to the license and notices supplied with that dataset. A recipient's right to
use, modify, redistribute, or sublicense that dataset arises under those upstream terms rather than under this
Agreement.

To the extent this Agreement is nevertheless construed as granting a sublicense in Code-Point Open information, that
sublicense is subject to the Open Government Licence v3.0 and the following acknowledgements:

> Contains Ordnance Survey data © Crown copyright and database right [year].
>
> Contains Royal Mail data © Royal Mail copyright and database right [year].
>
> Contains National Statistics data © Crown copyright and database right [year].

Any further sublicense of that information must contain the same acknowledgements and require any further sublicense to
impose the same requirement.

The canonical, versioned attribution text for each dataset ships with that dataset and is generated from its recorded
provenance. This section exists so that a construction of this Agreement as a data sublicense does not make it a
defective one.

---

## 4b. Licensee-Supplied Data and Indemnification

Licensee is solely responsible for all data Licensee supplies, ingests, indexes, queries, retrieves, geocodes, trains
on, exports, or distributes using Mailwoman ("Licensee Data"), including verifying and holding all rights, licenses,
consents, and written third-party authorizations required for those uses.

This includes compliance with upstream dataset licenses, confidentiality obligations, deletion-on-termination terms,
third-party software restrictions (such as prohibitions on loading data into third-party software without licensor
consent), data-residency requirements, intellectual-property rights, and privacy or data-protection laws.

Licensor does not audit Licensee Data, makes no warranty regarding the legality of processing Licensee Data with
Mailwoman, and has no liability for legal outcomes, claims, penalties, or damages arising from Licensee Data or its
ingestion, training, indexing, retrieval, or redistribution.

Licensee will defend, indemnify, and hold harmless Licensor (Nirrius LLC d/b/a Sister Software) and its officers,
contributors, and affiliates from and against any third-party claim, demand, fine, loss, or reasonable legal expense
arising out of or relating to Licensee Data or Licensee's breach of third-party data or software restrictions when using
Mailwoman.

---

## 5. Fees

Fees, pricing, and commercial terms are determined separately and communicated by Licensor.

No rights are granted until payment terms are agreed in writing.

---

## 6. Term and Termination

This Agreement remains in effect until terminated.

Licensor may terminate this Agreement if Licensee materially breaches its terms.

Upon termination, Licensee must immediately cease use of Mailwoman under this Agreement and revert to AGPL-3.0-only terms if continued use is desired.

---

## 7. No Warranty

Mailwoman is provided under this Agreement "as is", without warranty of any kind, express or implied.

---

## 8. Liability

To the maximum extent permitted by law, Licensor shall not be liable for any damages arising from use of Mailwoman under this Agreement.

---

## 9. Governing Law

This Agreement shall be governed by the laws of the State of Delaware, United States, without regard to conflict of law principles. The parties consent to the exclusive jurisdiction and venue of the state and federal courts located in Delaware for any dispute arising out of or relating to this Agreement.

---

## 10. Relationship to AGPL

This Agreement is an alternative licensing option to AGPL-3.0-only.

If Licensee does not obtain or comply with this Agreement, all use of Mailwoman is governed solely by AGPL-3.0-only.

---

END OF TERMS
