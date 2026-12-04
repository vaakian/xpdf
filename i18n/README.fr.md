<div align="center">

# xpdf<sub>js</sub>

**Une boîte à outils PDF moderne en TypeScript, propulsée par PDFium (WebAssembly).**
Afficher · sélectionner · rechercher · annoter · commenter · remplir et signer · caviarder · réécrire · organiser · enregistrer, dans le navigateur et dans Node.js.

[Documentation](https://vaakian.github.io/xpdf/) · [Démo en ligne](https://vaakian.github.io/xpdf/demo/) · [Spécification de l’API](../docs/spec.md)

[English](../README.md) · [简体中文](./README.zh-CN.md) · [日本語](./README.ja.md) · Français

</div>

![démo](../docs/assets/demo.png)

## Pourquoi xpdfjs

- **Le moteur PDF de Chrome.** PDFium est le moteur qui affiche les PDF dans Chrome : vous obtenez la même fidélité, les mêmes polices et les mêmes formulaires.
- **Une API unique, compacte et cohérente.** Elle est asynchrone, typée et utilise des données simples ; toutes les valeurs géométriques partent du coin supérieur gauche et sont exprimées en points.
- **Tout est inclus.** Le composant `PDFViewer`, prêt à l’emploi, offre la sélection de texte, la recherche, des outils d’annotation avec poignées, des fils de commentaires, des formulaires à remplir dans la page, l’édition de texte sur place, l’annulation et l’impression.
- **Hors du thread principal.** `PDF.useWorker()` déplace PDFium dans un Web Worker sans rien changer à l’API.
- **De vraies modifications.** Les modifications écrivent de véritables objets PDF : annotations avec flux d’apparence, polices intégrées réduites aux caractères utilisés et chiffrement AES-256. Le contenu caviardé est supprimé du fichier enregistré, et non simplement masqué.

## Installation

```bash
npm i xpdfjs
```

## Tour d’horizon en 30 secondes

```ts
import { PDF } from 'xpdfjs';

const doc = await PDF.open('/report.pdf');            // URL, File, Blob, ArrayBuffer, Uint8Array, chemin (Node)

// rendu
const png = await doc.getPage(0).toPNG({ scale: 2 });
await doc.getPage(0).renderToCanvas(canvas, { scale: devicePixelRatio });

// texte, sélection et recherche
const text = await doc.getPage(0).getText();
const hits = await doc.search('revenue', { wholeWord: true });
const sel  = await doc.getPage(0).getSelection({ x: 72, y: 100 }, { x: 300, y: 140 });

// annoter
const page = doc.getPage(0);
await page.highlight('important', { color: 'yellow' });
await page.addNote({ x: 500, y: 60 }, 'Check this number');
await page.addInk([[{ x: 10, y: 10 }, { x: 80, y: 40 }]], { color: 'blue' });
await page.addStamp({ x: 400, y: 700, width: 150, height: 50 }, 'Approved');

// modifier
await page.replaceText('2023', '2024');
await page.addText('Reviewed', { x: 72, y: 40, fontSize: 14, color: 'green' });
await page.redact('ACME Corp');                         // supprime définitivement le contenu
await doc.addWatermark('CONFIDENTIAL');
await doc.addHeaderFooter({ footer: { right: '{page} / {pages}' } });

// toutes les écritures, dans le texte, les zones de texte et les champs
await PDF.addFallbackFont('/fonts/NotoSansSC-Regular.ttf');
await page.addText('你好', { x: 72, y: 60, fontSize: 14 });

// formulaires
await doc.fillForm({ name: 'Ada Lovelace', subscribe: true });

// pages
await doc.addPage({ size: 'A4' });
await doc.movePage(0, 3);
const merged = await PDF.merge([doc, '/appendix.pdf']);
const scans = await PDF.fromImages([jpgBytes, pngBytes], { size: 'A4' });

// enregistrer
const bytes = await doc.save({ encrypt: { userPassword: '', ownerPassword: 's3cret', permissions: { modify: false } } });
await doc.close();
```

## La visionneuse

```ts
import { PDF, PDFViewer } from 'xpdfjs';

const viewer = new PDFViewer(document.querySelector('#viewer')!, { zoom: 'fit-width' });
await viewer.open('/report.pdf');

viewer.setTool('highlight', { color: '#ffd400' });   // et aussi : select, pan, edit, ink, eraser, text, note, stamp, formes, redact …
await viewer.find('revenue');                        // surligne chaque résultat, puis viewer.findNext()
viewer.on('selectionchange', ({ text }) => console.log(text));

// toute modification faite via la visionneuse est annulable, y compris les vôtres
await viewer.edit('Rotate page', (doc) => doc.getPage(0).rotate(90));
await viewer.undo();
```

Seules les pages visibles sont rendues. La sélection de texte est calculée à partir des boîtes de glyphes de PDFium et dessinée sur le canvas. Sans couche de texte invisible, la sélection ne se décale jamais par rapport aux glyphes, et le menu contextuel natif reste utilisable.

| | |
|---|---|
| Lecture | Une page ou deux côte à côte, ajustement à la largeur ou à la page, zoom par pincement et Ctrl/⌘ + molette, netteté à tous les niveaux de zoom, papier clair, sombre ou sépia, liens, impression |
| Annotation | Marquage de texte, stylo, gomme, formes, lignes et flèches, zones de texte, notes avec réponses, tampons et images. Déplacer, redimensionner, recolorer, copier-coller, dupliquer |
| Édition | Cliquer sur une ligne pour la réécrire, déplacer et redimensionner des images, caviarder du texte ou des zones |
| Formulaires | Les champs se remplissent dans la page, au clavier ou à la souris |
| Création d’interface | Des événements pour tout, `toClientRect()` et `clientToPage()` pour vos propres calques, variables CSS, libellés traduisibles |

La [démo en ligne](https://vaakian.github.io/xpdf/demo/) repose sur cette API, et son panneau de code affiche l’appel correspondant à chacune de vos actions. Son code source se trouve dans [`demo/`](../demo).

## Utiliser un Web Worker (recommandé pour les applications)

```ts
// Vite
import PdfWorker from 'xpdfjs/worker?worker';
await PDF.useWorker(new PdfWorker());

// autres bundlers (syntaxe module worker standard ; vérifiée uniquement avec Vite pour l’instant)
await PDF.useWorker(new Worker(new URL('xpdfjs/worker', import.meta.url), { type: 'module' }));
```

## D’où vient `pdfium.wasm` ?

- **Node.js :** il est lu automatiquement dans `node_modules/@embedpdf/pdfium`.
- **Navigateurs :** par défaut, il est téléchargé depuis jsDelivr, dans la version exacte utilisée par le paquet. Pour l’héberger vous-même :

```ts
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'; // Vite
await PDF.init({ wasmUrl });                             // ou PDF.useWorker(worker, { wasmUrl })
```

## Fonctionnalités

| Domaine | Ce que vous obtenez |
|---|---|
| Rendu | Toute échelle ou résolution (DPI), ajustement à une taille, tuiles (`region`), rotation supplémentaire, fond transparent, niveaux de gris, mode impression, sortie PNG/Blob/canvas |
| Texte | Texte brut ; géométrie des caractères, mots et lignes ; détection de position précise au curseur près ; sélection par glissement, mot ou ligne dessinée sur le canvas ; texte dans un rectangle ; copie sans césures |
| Recherche | Respect de la casse et mots entiers, rectangles de surlignage par ligne, extraits de contexte, recherche incrémentale dans le document |
| Navigation | Lecture et écriture du plan, liens (annotations et URL détectées dans le texte), destinations nommées, étiquettes de page |
| Annotations | Surlignage, soulignement, texte barré, soulignement ondulé, note, texte libre, encre, rectangle, ellipse, ligne/flèche, polygone, polyligne, tampon (prédéfini ou image), lien, signe d’insertion, caviardage. Création, lecture, mise à jour et suppression complètes avec flux d’apparence ; fils de commentaires ; export et import JSON ; aplatissement |
| Formulaires | Lecture, remplissage et création de champs texte, cases à cocher, boutons radio, listes déroulantes et listes ; lecture des signatures numériques ; aplatissement |
| Édition | Remplacement de texte sur place dans sa propre police ; ajout de texte avec retour à la ligne et alignement, d’images et de formes vectorielles ; modification, déplacement ou suppression d’objets ; extraction d’images ; filigrane, en-tête et pied de page |
| Polices | Chargement de polices TrueType et OpenType ; polices de repli automatiques pour les écritures absentes des polices standard ; seuls les glyphes utilisés sont intégrés |
| Caviardage | Suppression réelle du contenu (texte, images, vecteurs), marquage puis application |
| Pages | Ajouter, supprimer, déplacer, réordonner, pivoter, dupliquer, importer, extraire, diviser, fusionner, imposer plusieurs pages par feuille, rogner ; images vers PDF ; cadres de page |
| Document | Métadonnées, langue, autorisations, chiffrement (AES-256) et déchiffrement, pièces jointes, arbre de structure des fichiers balisés, instantanés, enregistrement incrémental |
| Environnement | Navigateur (thread principal ou worker), Node.js ≥ 18, ESM et CJS, types TypeScript complets |

## Documentation

Ces documents sont en anglais.

- [Bien démarrer](../docs/guide/getting-started.md)
- Guides : [rendu](../docs/guide/rendering.md), [texte et recherche](../docs/guide/text-and-search.md), [annotations](../docs/guide/annotations.md), [édition](../docs/guide/editing.md), [polices](../docs/guide/fonts.md), [formulaires](../docs/guide/forms.md), [pages et documents](../docs/guide/pages.md), [visionneuse](../docs/guide/viewer.md), [worker et bundlers](../docs/guide/worker.md)
- [Spécification de l’API](../docs/spec.md)

## Développement

```bash
npm install
npm test          # vitest (Node)
npm run build     # tsup → dist/
npm run demo      # compile et lance la démo (Vite)
npm run docs:dev  # site de documentation (VitePress)
npm run e2e:viewer                     # visionneuse dans Chromium (npx playwright install chromium)
npm run e2e -- http://localhost:5173/  # la démo dans Chromium, pendant qu’elle tourne
```

## Licence

xpdfjs est sous licence MIT. PDFium est sous licence Apache-2.0 (Google, Foxit) ; la version WebAssembly provient de [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium) (MIT).
