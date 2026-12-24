import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../auth/access.js';

@ApiExcludeController()
@Public()
@Controller()
export class HomeController {
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  )
  index() {
    return page;
  }
}

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tomato Live · Delivery API</title>
  <style>
    * { box-sizing: border-box }
    body { margin: 0; background: #faf9f5; color: #1c2925; font: 1rem/1.5 system-ui, sans-serif }
    main { width: min(90%, 39rem); margin: clamp(2rem, 11vh, 8rem) auto }
    header { display: flex; align-items: center; gap: .75rem; font-size: .8rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase }
    h1 { margin: 1.6rem 0 .7rem; font-size: clamp(2.6rem, 10vw, 5rem); line-height: 1.05; letter-spacing: -.065em }
    p { color: #43534f; margin: 0; max-width: 32rem; font-size: 1.15rem }
    nav { display: grid; gap: .8rem; margin: 2rem 0 1.5rem }
    a { display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap; padding: 1.15rem 1.35rem; border: 1px solid #d9ded8; border-radius: .85rem; background: white; color: inherit; font-weight: 650; text-decoration: none }
    a:first-child { background: #bd301f; color: white; border-color: #bd301f }
    a:hover { text-decoration: underline; text-underline-offset: .25em }
    a:focus-visible { outline: 3px solid #116854; outline-offset: 3px }
    code { font: .9rem ui-monospace, monospace }
    footer { color: #53625f; font-size: .9rem }
  </style>
</head>
<body>
  <main>
    <header>
      <svg width="44" height="44" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#de3a25" d="M24 12C8 6 0 20 6 34c4 9 12 11 18 9 10 3 20-5 20-17 0-11-9-18-20-14Z"/>
        <path fill="#22624e" d="M22 11 12 8l6 6-6 5 11-3 6 5-2-7 10-2-10-2 3-7-5-1Z"/>
      </svg>
      Delivery API
    </header>
    <h1>Tomato Live</h1>
    <p>Dispatch paid orders to nearby riders and track each delivery with live location and arrival estimates.</p>
    <nav aria-label="API resources">
      <a href="/docs">Explore the API in Swagger <code>/docs</code></a>
      <a href="/docs-json">OpenAPI specification <code>/docs-json</code></a>
      <a href="/health/ready">Check database readiness <code>/health/ready</code></a>
    </nav>
    <footer>Use synthetic data only. Keep access tokens private.</footer>
  </main>
</body>
</html>`;
