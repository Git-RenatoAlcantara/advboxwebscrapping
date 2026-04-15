import { chromium, BrowserContext, Page } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

dotenv.config();

const BASE_URL = 'https://app.advbox.com.br';
const LOGIN_URL = `${BASE_URL}/login`;
const CUSTOMERS_URL = `${BASE_URL}/customers`;
const SESSION_DIR = path.resolve(__dirname, '..', 'session');
const SESSION_FILE = path.join(SESSION_DIR, 'state.json');

async function saveSession(context: BrowserContext): Promise<void> {
  if (!fs.existsSync(SESSION_DIR)) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
  }
  await context.storageState({ path: SESSION_FILE });
  console.log(`[Sessão] Salva em: ${SESSION_FILE}`);
}

async function login(page: Page): Promise<void> {
  const email = process.env.ADVBOX_EMAIL;
  const password = process.env.ADVBOX_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'Credenciais não encontradas. Defina ADVBOX_EMAIL e ADVBOX_PASSWORD no arquivo .env'
    );
  }

  console.log('[Login] Acessando página de login...');
  await page.goto(LOGIN_URL, { waitUntil: 'networkidle' });

  // Preenche email
  const emailInput = page.locator('input[type="email"], input[name="email"], input[placeholder*="mail" i]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 15000 });
  await emailInput.fill(email);

  // Preenche senha
  const passwordInput = page.locator('input[type="password"]').first();
  await passwordInput.waitFor({ state: 'visible', timeout: 10000 });
  await passwordInput.fill(password);

  // Clica em Entrar
  const submitBtn = page.locator('button[type="submit"], button:has-text("Entrar"), input[type="submit"]').first();
  await submitBtn.click();

  // Aguarda sair da tela de /login (pode ir para verificação ou direto para o app)
  await page.waitForURL((url) => !url.toString().includes('/login'), { timeout: 30000 });
  const afterLoginUrl = page.url();
  console.log('[Login] Redirecionado para:', afterLoginUrl);

  // Verifica se chegou em uma página autenticada do app
  const isFullyAuthenticated = (url: URL) => {
    const s = url.toString();
    return (
      !s.includes('/login') &&
      !s.includes('/verify') &&
      !s.includes('/2fa') &&
      !s.includes('/otp') &&
      !s.includes('/confirm') &&
      !s.includes('/code')
    );
  };

  if (!isFullyAuthenticated(new URL(afterLoginUrl))) {
    // Está numa tela de verificação de código — o browser está aberto e visível
    console.log('\n╔══════════════════════════════════════════════════════╗');
    console.log('║  VERIFICAÇÃO NECESSÁRIA                              ║');
    console.log('║  Verifique seu e-mail/SMS e insira o código          ║');
    console.log('║  NO NAVEGADOR que está aberto na sua tela.           ║');
    console.log('║  O robô continuará automaticamente após confirmar.   ║');
    console.log('╚══════════════════════════════════════════════════════╝\n');

    // Aguarda até 5 minutos para o usuário digitar o código no browser e ser redirecionado
    await page.waitForURL(isFullyAuthenticated, { timeout: 300000 });
    console.log('[Verificação] Código aceito! URL atual:', page.url());
  } else {
    console.log('[Login] Autenticado com sucesso! URL atual:', page.url());
  }
}

async function extractContactDetail(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const form = document.querySelector('form.customer-data') as HTMLFormElement | null;
    if (!form) return {} as Record<string, string>;

    const val = (name: string): string => {
      const el = form.querySelector(`[name="${name}"]`) as HTMLInputElement | null;
      return el?.value?.trim() ?? '';
    };

    const selText = (name: string): string => {
      const sel = form.querySelector(`select[name="${name}"]`) as HTMLSelectElement | null;
      if (!sel) return '';
      return (sel.options[sel.selectedIndex]?.text ?? '').trim();
    };

    const selTextById = (id: string): string => {
      const sel = document.getElementById(id) as HTMLSelectElement | null;
      if (!sel) return '';
      return (sel.options[sel.selectedIndex]?.text ?? '').trim();
    };

    const actionUrl = form.getAttribute('action') ?? '';

    return {
      'Nome': (form.querySelector('h1.customer_name span')?.textContent ?? val('name')).replace(/^\s+/, '').trim(),
      'CPF/CNPJ': val('identification'),
      'RG': val('document'),
      'Data de nascimento': val('birthdate'),
      'Estado civil': selText('maritalstatus_id'),
      'Profissão': val('occupation'),
      'Sexo': selText('gender'),
      'Nacionalidade': val('nationality'),
      'Celular': val('cellphone'),
      'Telefone': val('phone'),
      'E-mail': val('email'),
      'CEP': val('postalcode'),
      'País': selText('country'),
      'Estado': selTextById('customer-state-fake'),
      'Cidade': selTextById('customer-city-fake'),
      'Endereço': val('street'),
      'Bairro': val('region'),
      'Anotações gerais': val('notes'),
      'Origem da pessoa': selText('customers_origins_id'),
      'Nome da mãe': val('mother'),
      'PIS/PASEP': val('number_pis'),
      'CTPS': val('number_ctps'),
      'CID': val('number_cid'),
      '_id': actionUrl.split('/').pop() ?? '',
      '_url': actionUrl,
    };
  });
}

async function fetchContacts(page: Page, _context: BrowserContext): Promise<void> {
  console.log('[Contatos] Navegando para:', CUSTOMERS_URL);
  await page.goto(CUSTOMERS_URL, { waitUntil: 'networkidle', timeout: 30000 });

  if (page.url().includes('/login')) {
    throw new Error('[Contatos] Sessão expirada — redirecionado para login.');
  }

  await page.waitForTimeout(3000);

  // Detecta qual ID a DataTable usa
  const tableId: string = await page.evaluate(() => {
    const wrapper = document.querySelector('[id$="_wrapper"][id*="DataTables"]');
    if (wrapper) return wrapper.id.replace('_wrapper', '');
    const table = document.querySelector('table[id*="DataTables"]');
    if (table) return table.id;
    const dt = document.querySelector('table.dataTable');
    return dt?.id ?? '';
  });

  console.log(`[Contatos] ID da tabela detectado: "${tableId}"`);

  if (!tableId) {
    const html = await page.content();
    fs.writeFileSync(path.resolve(__dirname, '..', 'customers.html'), html, 'utf-8');
    throw new Error('[Contatos] Tabela não encontrada. HTML salvo em customers.html para diagnóstico.');
  }

  await page.waitForSelector(`#${tableId} tbody tr`, { state: 'visible', timeout: 30000 });

  // Seleciona maior número de registros por página
  const pageSizeSelect = page.locator(`select[name="${tableId}_length"]`);
  const hasPagination = await pageSizeSelect.isVisible().catch(() => false);
  if (hasPagination) {
    const values = await pageSizeSelect.locator('option').evaluateAll(
      (opts) => opts.map((o) => (o as HTMLOptionElement).value)
    );
    const maxValue = values[values.length - 1];
    console.log(`[Contatos] Selecionando ${maxValue} registros por página...`);
    await pageSizeSelect.selectOption(maxValue);
    await page.waitForTimeout(2000);
    await page.waitForLoadState('networkidle');
  }

  const totalRows = await page.locator(`#${tableId} tbody tr:not(:has(td.dataTables_empty))`).count();
  console.log(`[Contatos] ${totalRows} contato(s) encontrado(s). Iniciando extração de detalhes...\n`);

  // Arquivo de saída — retoma de onde parou se já existir
  const outputPath = path.resolve(__dirname, '..', 'contacts.json');
  const allContacts: Array<Record<string, string>> = fs.existsSync(outputPath)
    ? JSON.parse(fs.readFileSync(outputPath, 'utf-8'))
    : [];
  const startIndex = allContacts.length;
  if (startIndex > 0) {
    console.log(`[Contatos] Retomando a partir do contato ${startIndex + 1}...\n`);
  }

  for (let i = startIndex; i < totalRows; i++) {
    const row = page.locator(`#${tableId} tbody tr:not(:has(td.dataTables_empty))`).nth(i);
    const nome = await row.locator('td').first().innerText().catch(() => `contato_${i}`);

    process.stdout.write(`[Contatos] (${i + 1}/${totalRows}) ${nome.trim()}...`);

    try {
      // Clica na linha — abre popup (sem mudança de URL)
      await row.click();

      // Aguarda o formulário do popup aparecer
      await page.waitForSelector('form.customer-data', { state: 'visible', timeout: 10000 });
      await page.waitForTimeout(200);

      const detail = await extractContactDetail(page);
      allContacts.push(detail);
      process.stdout.write(' OK\n');
    } catch (err) {
      process.stdout.write(` ERRO: ${err instanceof Error ? err.message.split('\n')[0] : err}\n`);
      allContacts.push({ Nome: nome.trim(), _erro: 'falha ao carregar popup' });
    }

    // Fecha o popup com Escape e aguarda sumir
    await page.keyboard.press('Escape');
    await page.waitForSelector('form.customer-data', { state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(100);

    // Salva progresso a cada 50 contatos
    if ((i + 1) % 50 === 0) {
      fs.writeFileSync(outputPath, JSON.stringify(allContacts, null, 2), 'utf-8');
      console.log(`[Contatos] Progresso salvo: ${allContacts.length} / ${totalRows}`);
    }
  }

  fs.writeFileSync(outputPath, JSON.stringify(allContacts, null, 2), 'utf-8');
  console.log(`\n[Contatos] Concluído! ${allContacts.length} contato(s) salvos em: ${outputPath}`);
}

async function main(): Promise<void> {
  const sessionExists = fs.existsSync(SESSION_FILE);

  const headless = process.env.HEADLESS === 'true';
  const browser = await chromium.launch({
    headless,
    slowMo: headless ? 0 : 50,
  });

  let context: BrowserContext;

  if (sessionExists) {
    console.log('[Sessão] Carregando sessão salva...');
    context = await browser.newContext({ storageState: SESSION_FILE });
  } else {
    console.log('[Sessão] Nenhuma sessão encontrada. Realizando login...');
    context = await browser.newContext();
  }

  const page = await context.newPage();

  try {
    if (!sessionExists) {
      await login(page);
      await saveSession(context);
    } else {
      // Valida se a sessão ainda é válida tentando acessar a página protegida
      await page.goto(CUSTOMERS_URL, { waitUntil: 'networkidle', timeout: 30000 });
      if (page.url().includes('/login')) {
        console.log('[Sessão] Sessão expirada. Realizando novo login...');
        await login(page);
        await saveSession(context);
      } else {
        console.log('[Sessão] Sessão válida. Pulando login.');
      }
    }

    await fetchContacts(page, context);
  } catch (error) {
    console.error('[Erro]', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();

