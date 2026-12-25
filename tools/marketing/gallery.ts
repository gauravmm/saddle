export type Asset = {
  name: string;
  alt: string;
  width: number;
  height: number;
  data: Buffer;
};
export type Field = {
  name: string;
  label: string;
  value: string;
  limit: number;
};

function escape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function picture({ name, alt, width, height }: Asset) {
  return `<figure>
    <a href="${name}"><img src="${name}" width="${width}" height="${height}" alt="${escape(alt)}"></a>
    <figcaption><a download href="${name}">${name}</a> · ${width} × ${height}<p>${escape(alt)}</p></figcaption>
  </figure>`;
}

function field({ name, label, value, limit }: Field) {
  return `<article>
    <h3><a download href="${name}">${label}</a> <small>${value.length} / ${limit}</small></h3>
    <div>${escape(value)}</div>
  </article>`;
}

export function gallery(release: string, images: Asset[], fields: Field[]) {
  return `<!doctype html>
<html lang="en-US">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Saddle · Google Play · ${release}</title>
<style>
*{box-sizing:border-box}
body{margin:auto;padding:clamp(1rem,4vw,4rem);max-width:1500px;background:#faf8f3;color:#2d3134;font:100%/1.5 system-ui,sans-serif}
a{color:#973d26;text-underline-offset:.2em}
h1,h2,h3,figure,p{margin:0}
h1{font-size:clamp(1.8rem,4vw,3rem);letter-spacing:-.04em}
h2{font-size:1.6rem;border-top:1px solid #cec7bc;margin:2rem 0 1rem;padding-top:1rem}
header p,small,figcaption{color:#56504c;font-weight:400}
section{display:grid;gap:1.4rem;align-items:start}
.brand{grid-template-columns:1fr 2.048fr}
.phone{grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))}
.fold{grid-template-columns:1fr 1.333fr .625fr}
img{display:block;max-width:100%;height:auto;width:100%;border:1px solid #e3ded5}
figcaption{font-size:.875rem;margin-top:.7rem}
figcaption p{margin-top:.35rem}
article{margin-bottom:1.75rem;max-width:72ch}
article div{white-space:pre-line}
h3{margin-bottom:.4rem}
small{margin-left:.45rem}
@media(max-width:780px){.fold,.brand{grid-template-columns:1fr}.brand img[src="icon.png"]{max-width:10rem}}
</style>
<main>
<header><p>Google Play · English (US) · ${release}</p><h1>${escape(fields[0].value)}</h1><p>${escape(fields[1].value)}</p></header>
<h2>Icon and feature graphic</h2>
<section class="brand">${images.slice(0, 2).map(picture).join('')}</section>
<h2>Phone</h2>
<section class="phone">${images
    .filter(image => image.name.startsWith('phone-'))
    .map(picture)
    .join('')}</section>
<h2>Foldable</h2>
<section class="fold">${images
    .filter(image => image.name.startsWith('foldable-'))
    .map(picture)
    .join('')}</section>
<h2>Listing and release notes</h2>
${fields.map(field).join('')}
<a href="alt-text.txt" download>Download all image descriptions</a>
</main>
</html>\n`;
}
