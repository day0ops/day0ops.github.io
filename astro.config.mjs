import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { isUnlisted } from './src/config/site.ts';

export default defineConfig({
  site: 'https://day0ops.com',
  base: '/',
  output: 'static',
  trailingSlash: 'always',
  integrations: [mdx(), sitemap({ filter: (page) => !isUnlisted(new URL(page).pathname) })],
});
