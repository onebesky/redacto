# @skybearlabs/redacto-ner

Finds person names for [redacto](https://github.com/onebesky/redacto) with a named-entity recognition model that runs on your machine. No text is sent anywhere.

redacto's built-in name detection is rule-based and misses lone first names, uncommon names and names without a cue. This package adds a model for those cases. It is optional: the redacto core stays free of dependencies and models.

## Install

```sh
npm install @skybearlabs/redacto @skybearlabs/redacto-ner @huggingface/transformers
```

[Transformers.js](https://huggingface.co/docs/transformers.js) runs the model. It is a peer dependency so that you choose its version.

## Usage

```ts
import { defaultDetectors, redactAsync, restore } from '@skybearlabs/redacto';
import { nerDetector } from '@skybearlabs/redacto-ner';

const ner = nerDetector();

const { text, map } = await redactAsync('Thanks, Priyanka. Regards, Tom', {
  detectors: [...defaultDetectors, ner],
});
// 'Thanks, [PERSON_1]. Regards, [PERSON_2]'

restore(text, map);
// 'Thanks, Priyanka. Regards, Tom'
```

The detector is asynchronous. Use it with `redactAsync`, `detectAsync` and `redactObjectAsync`, or with the same methods of a redactor or session:

```ts
import { createRedactor, defaultDetectors } from '@skybearlabs/redacto';

const redactor = createRedactor({ detectors: [...defaultDetectors, ner], strategy: 'fake' });
const session = redactor.session();
const turn = await session.redactAsync(userMessage);
```

Create the detector once and reuse it; the model is loaded on first use and kept in memory. Call `await ner.load()` at startup if you would rather pay that cost up front.

On the command line:

```sh
redacto redact notes.txt --ner -m notes.map.json
```

## Options

| Option            | Default                  | Description                                                                                                 |
| ----------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `model`           | `'Xenova/bert-base-NER'` | A model id on the Hugging Face hub, or a local folder. A token-classification model with ONNX weights       |
| `labels`          | `{ PER: 'PERSON' }`      | Which model labels to report, and as which entity type. Unlisted labels are ignored                         |
| `minScore`        | `0.5`                    | Ignore entities the model is less sure about                                                                |
| `pipelineOptions` |                          | Passed to the Transformers.js `pipeline()` call. `dtype` defaults to `'q8'` (8-bit quantized, about 110 MB) |
| `classifier`      |                          | Your own token classifier, in place of loading `model`                                                      |
| `maxChunkLength`  | `1000`                   | Longest piece of text, in characters, handed to the model at once                                           |
| `name`            | `'ner'`                  | Detector name reported on entities                                                                          |

To report places and organisations as well:

```ts
nerDetector({ labels: { PER: 'PERSON', LOC: 'LOCATION', ORG: 'ORGANIZATION' } });
```

## Running fully offline

By default the model (about 110 MB) is downloaded from the Hugging Face hub the first time it is used, then read from a local cache. Nothing but the model files is fetched, and your text is never uploaded. To avoid that download as well, fetch the model in advance and point the detector at the folder:

```ts
nerDetector({
  model: './models/bert-base-NER',
  pipelineOptions: { local_files_only: true },
});
```

## Limitations

- **It makes mistakes.** A model is better at names than rules are, and still misses some and flags words that are not names. Names you already know should be passed to redacto as `terms`; that remains the most reliable source.
- **The default model is English**, trained on news text. It does not find names written in lowercase or all capitals, and it is weaker on chat-style writing and other languages. Choose a model that fits your data.
- **It is slow compared with rules**: roughly 10 to 50 ms per paragraph on a CPU.
- **Context matters.** A name that follows a long run of codes, hashes or other non-prose text is more likely to be missed.
- **Results depend on the model version.** Pin the model, or keep a local copy, if you need stable output.
- **Long texts are split** into pieces the model can read. A name cut by a split may be missed; splits prefer paragraph and sentence boundaries to make that rare.

## License

MIT
