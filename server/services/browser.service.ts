import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  Browser,
  BrowserContext,
  chromium,
  Page,
  Route,
} from 'playwright';
import {
  LayoutData,
  ResponsiveResult,
  ResponsiveViewportResult,
  WebsiteInspection,
} from '../types.js';
import { validatePublicUrl } from '../utils/url-safety.js';

const ARTIFACT_ROOT = path.resolve('server/artifacts/screenshots');

interface RouteSafetyCache {
  [host: string]: Promise<boolean>;
}

export class BrowserService {
  private browser?: Browser;
  private readonly routeSafetyCache: RouteSafetyCache = {};

  async inspectWebsite(url: string): Promise<WebsiteInspection> {
    const normalizedUrl = await validatePublicUrl(url);
    const context = await this.createSafeContext({
      width: 1440,
      height: 1000,
    });

    try {
      const page = await context.newPage();
      await this.navigate(page, normalizedUrl);
      const finalUrl = page.url();
      await validatePublicUrl(finalUrl);

      const [title, content, layout] = await Promise.all([
        page.title(),
        this.collectPageContent(page),
        this.collectLayout(page),
      ]);
      const screenshotUrl = await this.captureScreenshot(page, 'website');

      return {
        title,
        requestedUrl: normalizedUrl,
        finalUrl,
        screenshotUrl,
        ...content,
        layout,
      };
    } finally {
      await context.close();
    }
  }

  async inspectResponsive(url: string): Promise<ResponsiveResult> {
    const normalizedUrl = await validatePublicUrl(url);
    const viewports = [
      { name: 'desktop' as const, width: 1440, height: 1000 },
      { name: 'tablet' as const, width: 768, height: 1024 },
      { name: 'mobile' as const, width: 390, height: 844 },
    ];
    const results: ResponsiveViewportResult[] = [];

    for (const viewport of viewports) {
      const context = await this.createSafeContext({
        width: viewport.width,
        height: viewport.height,
      });
      try {
        const page = await context.newPage();
        await this.navigate(page, normalizedUrl);
        await validatePublicUrl(page.url());
        const dimensions = await page.evaluate(() => ({
          documentWidth: Math.max(
            document.documentElement.scrollWidth,
            document.body?.scrollWidth ?? 0,
          ),
          viewportWidth: window.innerWidth,
          hasHorizontalOverflow:
            Math.max(
              document.documentElement.scrollWidth,
              document.body?.scrollWidth ?? 0,
            ) > window.innerWidth + 1,
        }));
        const screenshotUrl = await this.captureScreenshot(
          page,
          `responsive-${viewport.name}`,
        );
        const visibleIssues = await this.findVisibleLayoutIssues(page);

        results.push({
          name: viewport.name,
          viewportWidth: viewport.width,
          viewportHeight: viewport.height,
          documentWidth: dimensions.documentWidth,
          hasHorizontalOverflow: dimensions.hasHorizontalOverflow,
          screenshotUrl,
          visibleIssues,
        });
      } finally {
        await context.close();
      }
    }

    const observations = results.map((result) => {
      if (result.hasHorizontalOverflow) {
        return `${result.name} viewport has horizontal overflow (${result.documentWidth}px content at ${result.viewportWidth}px viewport).`;
      }
      return `${result.name} viewport has no detected horizontal overflow.`;
    });

    return {
      url: normalizedUrl,
      viewports: results,
      observations,
    };
  }

  async close(): Promise<void> {
    await this.browser?.close();
    this.browser = undefined;
  }

  private async getBrowser(): Promise<Browser> {
    if (!this.browser) {
      this.browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox'],
      });
    }
    return this.browser;
  }

  private async createSafeContext(viewport: {
    width: number;
    height: number;
  }): Promise<BrowserContext> {
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      ignoreHTTPSErrors: false,
    });
    await context.route('**/*', async (route) => {
      await this.routeSafely(route);
    });
    return context;
  }

  private async routeSafely(route: Route): Promise<void> {
    const requestUrl = route.request().url();
    let parsed: URL;
    try {
      parsed = new URL(requestUrl);
    } catch {
      await route.abort();
      return;
    }

    if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') {
      await route.continue();
      return;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      await route.abort();
      return;
    }

    const host = parsed.hostname.toLowerCase();
    const cached = this.routeSafetyCache[host];
    const allowed =
      cached ??
      (this.routeSafetyCache[host] = validatePublicUrl(parsed.href)
        .then(() => true)
        .catch(() => false));
    if (await allowed) {
      await route.continue();
    } else {
      await route.abort();
    }
  }

  private async navigate(page: Page, url: string): Promise<void> {
    await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    await page
      .waitForLoadState('networkidle', { timeout: 5_000 })
      .catch(() => undefined);
  }

  private async captureScreenshot(
    page: Page,
    label: string,
  ): Promise<string> {
    await mkdir(ARTIFACT_ROOT, { recursive: true });
    const filename = `${label}-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2)}.png`;
    await page.screenshot({
      path: path.join(ARTIFACT_ROOT, filename),
      fullPage: true,
      timeout: 30_000,
    });
    return `/artifacts/screenshots/${filename}`;
  }

  private async collectPageContent(page: Page): Promise<
    Pick<
      WebsiteInspection,
      'headings' | 'links' | 'buttons' | 'images' | 'forms'
    >
  > {
    return page.evaluate(() => {
      const headings = Array.from(
        document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'),
      )
        .slice(0, 100)
        .map((element) => ({
          level: Number(element.tagName.slice(1)),
          text: element.textContent?.trim() ?? '',
          id: element.id,
        }));

      const links = Array.from(
        document.querySelectorAll<HTMLAnchorElement>('a[href]'),
      )
        .slice(0, 100)
        .map((element) => ({
          text: element.textContent?.trim() ?? '',
          href: element.href,
          isInternal: element.hostname === window.location.hostname,
        }));

      const buttons = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button'),
      )
        .slice(0, 100)
        .map((element) => ({
          text: element.textContent?.trim() ?? '',
          ariaLabel: element.getAttribute('aria-label') ?? '',
          title: element.getAttribute('title') ?? '',
          type: element.type,
        }));

      const images = Array.from(
        document.querySelectorAll<HTMLImageElement>('img'),
      )
        .slice(0, 100)
        .map((element) => ({
          src: element.currentSrc || element.src,
          alt: element.getAttribute('alt') ?? '',
          hasAltAttribute: element.hasAttribute('alt'),
          width: element.naturalWidth,
          height: element.naturalHeight,
        }));

      const forms = Array.from(
        document.querySelectorAll<HTMLFormElement>('form'),
      )
        .slice(0, 50)
        .map((form) => ({
          action: form.action,
          method: form.method,
          inputs: Array.from(
            form.querySelectorAll<HTMLInputElement>(
              'input, select, textarea',
            ),
          )
            .slice(0, 50)
            .map((input) => {
              const label = input.id
                ? form.querySelector<HTMLLabelElement>(
                    `label[for="${input.id}"]`,
                  )
                : null;
              return {
                type: input.type || input.tagName.toLowerCase(),
                name: input.name,
                id: input.id,
                placeholder: input.getAttribute('placeholder') ?? '',
                ariaLabel: input.getAttribute('aria-label') ?? '',
                labelText: label?.textContent?.trim() ?? '',
              };
            }),
        }));

      return { headings, links, buttons, images, forms };
    });
  }

  private async collectLayout(page: Page): Promise<LayoutData> {
    return page.evaluate(() => {
      const bodyStyle = window.getComputedStyle(document.body);
      const documentWidth = Math.max(
        document.documentElement.scrollWidth,
        document.body?.scrollWidth ?? 0,
      );
      return {
        viewportWidth: window.innerWidth,
        documentWidth,
        bodyWidth: document.body?.getBoundingClientRect().width ?? 0,
        hasHorizontalOverflow: documentWidth > window.innerWidth + 1,
        headerCount: document.querySelectorAll('header').length,
        navCount: document.querySelectorAll('nav').length,
        mainCount: document.querySelectorAll('main').length,
        footerCount: document.querySelectorAll('footer').length,
        sectionCount: document.querySelectorAll('section').length,
        formCount: document.querySelectorAll('form').length,
        fontFamily: bodyStyle.fontFamily,
        primaryTextColor: bodyStyle.color,
        backgroundColor: bodyStyle.backgroundColor,
        visibleTextSample: (document.body?.innerText ?? '').slice(0, 5000),
      };
    });
  }

  private async findVisibleLayoutIssues(page: Page): Promise<string[]> {
    return page.evaluate(() => {
      const issues: string[] = [];
      const viewportWidth = window.innerWidth;
      const clipped = Array.from(
        document.querySelectorAll<HTMLElement>('button,a,input,nav,header'),
      )
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.width > 0 &&
            (rect.right > viewportWidth + 2 || rect.left < -2)
          );
        })
        .slice(0, 5);

      if (clipped.length) {
        issues.push(
          `${clipped.length} interactive or navigation element(s) extend beyond the viewport.`,
        );
      }
      if (document.documentElement.scrollWidth > viewportWidth + 1) {
        issues.push('The document is wider than the viewport.');
      }
      return issues;
    });
  }
}
