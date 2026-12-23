import { AIMQ_BASE, IMAGE_MODEL, generate, imageApiBase, imageBlob, imageFields, listImageModels, optimize, optimizerEndpoint, originalPlan } from './api.js';

const byId = id => document.getElementById(id);
const example = '给咖啡店做一张开业海报，暖一点，标题写「周六开业」。';
const optimizerFields = ['optimizer-url', 'optimizer-model', 'optimizer-key'];
let imageConnectionRevision = 0;
let config;
let busy = false;
let fallback;
let previews = [];

function showPage(focus = false) {
  const settings = location.hash === '#settings';
  byId('workbench').hidden = settings;
  byId('settings').hidden = !settings;
  byId('nav-workbench').toggleAttribute('aria-current', !settings);
  byId('nav-settings').toggleAttribute('aria-current', settings);
  byId(settings ? 'nav-settings' : 'nav-workbench').setAttribute('aria-current', 'page');
  if (focus && ['#settings', '#workbench', ''].includes(location.hash)) {
    byId(settings ? 'settings-title' : 'workspace-title').focus();
  }
}

showPage();
window.addEventListener('hashchange', () => showPage(true));

if (location.protocol === 'https:' && location.hostname.endsWith('.github.io')) {
  const account = location.hostname.split('.')[0];
  const project = location.pathname.split('/').filter(Boolean)[0] ?? `${account}.github.io`;
  const instructions = document.createElement('a');
  instructions.href = `https://github.com/${account}/${project}#发布到-github-pages`;
  instructions.textContent = '查看连接器下载与启动方法';
  byId('connector-help').replaceChildren('从 GitHub Pages 生图需要启动本机连接器。', instructions, '。');
}

function readOptimizer() {
  const value = Object.fromEntries(optimizerFields.map(id => [id, byId(id).value.trim()]));
  if (!Object.values(value).every(Boolean)) throw new Error('请填好优化服务的地址、模型 ID 和 API Key。');
  if (!URL.canParse(value['optimizer-url'])) throw new Error('请填写完整的优化服务 HTTPS 地址。');
  return { endpoint: optimizerEndpoint(value['optimizer-url']), model: value['optimizer-model'], key: value['optimizer-key'] };
}

function readImageConnection() {
  const url = byId('image-url').value.trim();
  const key = byId('image-key').value.trim();
  if (!URL.canParse(url)) throw new Error('请填写完整的生图 HTTPS 地址。');
  if (!key) throw new Error('请填写生图 API Key。');
  return { base: imageApiBase(url), key };
}

function refresh() {
  byId('setup-note').hidden = Boolean(config);
  byId('active-model').hidden = !config;
  byId('active-model').textContent = config ? `当前模型：${config.image.model}` : '';
  byId('generate').disabled = !config;
  if (busy) byId('generate').setAttribute('aria-disabled', 'true');
  else byId('generate').removeAttribute('aria-disabled');
  byId('use-original').hidden = !fallback;
  byId('use-original').disabled = busy;
  byId('clear-reference').hidden = !byId('reference').files.length;
  for (const id of ['prompt', 'reference', 'example', 'clear-reference']) byId(id).disabled = busy;
}

byId('settings-form').addEventListener('submit', event => {
  event.preventDefault();
  const status = byId('settings-status');
  try {
    const model = byId('image-model').value.trim();
    if (!model) throw new Error('请从列表选择或填写生图模型 ID。');
    config = {
      image: { ...readImageConnection(), model, profile: byId('image-profile').value,
        responseFormat: byId('image-response').value, editFormat: byId('image-edit-format').value },
      optimizer: readOptimizer(),
    };
    fallback = undefined;
    refresh();
    status.textContent = '配置已保存到当前页面。';
    byId('generation-status').textContent = busy ? byId('generation-status').textContent : '连接配置已保存。';
    location.hash = 'workbench';
  } catch (error) {
    status.textContent = error.message;
  }
});

byId('clear-settings').addEventListener('click', () => {
  config = undefined;
  fallback = undefined;
  byId('settings-form').reset();
  modelBase = AIMQ_BASE;
  clearModelList();
  for (const id of ['image-test-status', 'optimizer-test-status']) byId(id).textContent = '';
  byId('settings-status').textContent = '已清除当前配置。';
  refresh();
});

function bindTest(buttonId, statusId, test, pending = '正在测试连接……') {
  const button = byId(buttonId);
  const status = byId(statusId);
  button.addEventListener('click', async () => {
    button.disabled = true;
    byId('clear-settings').disabled = true;
    status.textContent = pending;
    try {
      status.textContent = await test();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
      byId('clear-settings').disabled = byId('test-image').disabled || byId('test-optimizer').disabled;
    }
  });
}

const modelList = byId('image-model-list');
const modelInput = byId('image-model');
let modelBase = AIMQ_BASE;

function clearModelList() {
  imageConnectionRevision++;
  modelList.replaceChildren();
  byId('model-picker').hidden = true;
  byId('image-test-status').textContent = '';
}

byId('image-key').addEventListener('input', clearModelList);
byId('image-url').addEventListener('input', () => {
  clearModelList();
  let base;
  try { base = imageApiBase(byId('image-url').value.trim()); } catch { return; }
  if (base === modelBase) return;
  if (new URL(base).origin !== new URL(modelBase).origin && byId('image-key').value) {
    byId('image-key').value = '';
    byId('image-test-status').textContent = '已更换服务，请填写新服务的 API Key。';
  }
  modelBase = base;
  modelInput.value = base === AIMQ_BASE ? IMAGE_MODEL : '';
});
modelList.addEventListener('change', () => {
  if (modelList.value) modelInput.value = modelList.value;
});
modelInput.addEventListener('input', () => {
  modelList.value = modelInput.value.trim();
  if (modelList.selectedIndex === -1) modelList.selectedIndex = 0;
});

bindTest('test-image', 'image-test-status', async () => {
  clearModelList();
  byId('image-test-status').textContent = '正在读取模型列表……';
  const revision = imageConnectionRevision;
  let models;
  try {
    models = await listImageModels(readImageConnection());
  } catch (error) {
    if (revision !== imageConnectionRevision) return '';
    throw new Error(`${error.message} 若该服务不提供模型列表，可直接填写模型 ID。`);
  }
  if (revision !== imageConnectionRevision) return '';
  if (!models.length) return '服务返回了空列表，可以直接填写模型 ID。';
  const looksLikeImage = id => /image|dall[ _-]?e|flux|imagen|seedream|stable.?diffusion|midjourney/i.test(id);
  models.sort((a, b) => Number(looksLikeImage(b)) - Number(looksLikeImage(a)) || a.localeCompare(b));
  modelList.replaceChildren(new Option('请选择一个模型', ''), ...models.map(id => new Option(id, id)));
  modelList.value = models.includes(modelInput.value.trim()) ? modelInput.value.trim() : '';
  byId('model-picker').hidden = false;
  return `已读取 ${models.length} 个模型。可能用于生图的模型排在前面，请按服务商说明选择。`;
}, '正在读取模型列表……');

bindTest('test-optimizer', 'optimizer-test-status', async () => {
  await optimize(readOptimizer(), '画一个浅蓝色圆形。', false);
  return '连接成功，已收到可用的优化提示词。';
});

function inputChanged() {
  fallback = undefined;
  byId('generation-error').textContent = '';
  refresh();
}

byId('prompt').addEventListener('input', inputChanged);
byId('reference').addEventListener('change', inputChanged);
byId('clear-reference').addEventListener('click', () => {
  byId('reference').value = '';
  inputChanged();
  byId('reference').focus();
});
byId('example').addEventListener('click', () => {
  byId('prompt').value = example;
  inputChanged();
  byId('prompt').focus();
});

async function renderImage(item, index, original) {
  const figure = document.createElement('figure');
  const image = document.createElement('img');
  const caption = document.createElement('figcaption');
  const description = document.createElement('span');
  const link = document.createElement('a');
  let blob;
  let remote;
  const url = typeof item === 'string' ? item : item?.url;
  if (typeof url === 'string' && URL.canParse(url) && new URL(url).protocol === 'https:') remote = url;
  const base64 = item?.b64_json ?? /^data:image\/(?:png|jpeg|webp|gif);base64,(.+)$/s.exec(url)?.[1];
  if (typeof base64 === 'string' && base64) {
    try {
      blob = imageBlob(Uint8Array.from(atob(base64), character => character.charCodeAt(0)));
    } catch (error) {
      if (!remote) throw error;
    }
  }
  if (!blob && !remote) throw new Error('服务没有返回可用的图片。');
  if (!blob) {
    try {
      const response = await fetch(remote, { credentials: 'omit', signal: AbortSignal.timeout(12000) });
      if (response.ok) blob = imageBlob(new Uint8Array(await response.arrayBuffer()));
    } catch {
      // Some image hosts permit embedding but disallow browser downloads via fetch.
    }
  }
  if (blob) {
    link.href = URL.createObjectURL(blob);
    previews.push(link.href);
    link.download = `qinghua-${Date.now()}-${index}.${blob.type.split('/')[1]}`;
  } else {
    link.href = remote;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  image.alt = `根据以下描述生成的图片 ${index}：${original.slice(0, 150)}`;
  link.textContent = blob ? `下载图片 ${index}` : `打开原图 ${index}（新标签页）`;
  description.textContent = `图片 ${index}`;
  image.addEventListener('load', () => {
    description.textContent = `图片 ${index} · ${image.naturalWidth} × ${image.naturalHeight}`;
  });
  image.addEventListener('error', () => {
    image.hidden = true;
    description.textContent = `图片 ${index} 无法预览，可以尝试下方链接。`;
  });
  caption.append(description, link);
  figure.append(image, caption);
  image.src = link.href;
  return figure;
}

async function run(original, reference, useOriginal = false) {
  if (busy || !config) return;
  const settings = config;
  const progress = byId('generation-status');
  const errorMessage = byId('generation-error');
  busy = true;
  fallback = undefined;
  errorMessage.textContent = '';
  refresh();

  try {
    let plan = originalPlan(original);
    if (!useOriginal) {
      progress.textContent = '正在整理描述和选择生成设置……';
      try {
        plan = await optimize(settings.optimizer, original, Boolean(reference));
      } catch (error) {
        if (config === settings) fallback = { original, reference };
        throw new Error(`提示词优化失败：${error.message} 你可以检查连接设置，或用原文和默认设置生成。`);
      }
    }
    if (config !== settings) throw new Error('连接设置已变更，本次未提交生图。');
    const fields = imageFields(settings.image, plan);
    progress.textContent = reference ? '正在按描述改图，可能需要几分钟……' : '正在生成图片，可能需要几分钟……';
    let result;
    try {
      result = await generate(settings.image, fields, reference);
    } catch (error) {
      const unknown = error.message.startsWith('没有收到') || error.message.startsWith('服务没有在规定时间');
      throw new Error(unknown ? `${error.message} 请求状态未确认；请先检查服务用量，再决定是否重试。` : error.message);
    }
    const entries = result?.data ?? result?.images ?? result;
    const images = Array.isArray(entries) ? entries : [entries];
    const oldPreviews = previews;
    previews = [];
    const figures = await Promise.allSettled(images.map((item, index) => renderImage(item, index + 1, original)));
    const ready = figures.filter(item => item.status === 'fulfilled').map(item => item.value);
    if (!ready.length) {
      previews = oldPreviews;
      throw new Error('服务已响应，但没有可显示的图片。请先检查服务用量。');
    }
    for (const url of oldPreviews) URL.revokeObjectURL(url);
    byId('results').replaceChildren(...ready);
    byId('empty').hidden = true;
    byId('run-details').hidden = false;
    byId('sent-original').textContent = original;
    byId('sent-prompt').textContent = fields.prompt;
    const quality = { low: '低', medium: '中', high: '高', auto: '自动', standard: '标准', hd: '高清' };
    byId('sent-settings').textContent = `${fields.model} · ${fields.size ?? '默认尺寸'} · ${fields.n ? `${fields.n} 张` : '默认张数'} · 质量：${quality[fields.quality] ?? '服务默认'}`;
    progress.textContent = `已收到 ${ready.length} 张图片，请在结果区下载或打开原图。`;
    if (ready.length < Math.max(fields.n ?? 1, images.length)) errorMessage.textContent = '部分图片未返回或无法读取。';
    else if (plan.n && fields.n !== plan.n) errorMessage.textContent = '当前模型每次只能生成一张。';
  } catch (error) {
    progress.textContent = '';
    errorMessage.textContent = error.message;
  } finally {
    busy = false;
    refresh();
  }
}

byId('generate-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !config) return;
  const original = byId('prompt').value.trim();
  const reference = byId('reference').files[0];
  if (!original) {
    byId('generation-error').textContent = '请先写一句你想画什么。';
    byId('prompt').focus();
    return;
  }
  if (reference && (!/\.(png|jpe?g|webp)$/i.test(reference.name) || reference.size > 20 * 1024 ** 2 || !reference.size)) {
    byId('generation-error').textContent = '请选择一张不超过 20 MB 的 PNG、JPEG 或 WebP 图片。';
    byId('reference').focus();
    return;
  }
  run(original, reference);
});

byId('use-original').addEventListener('click', () => {
  if (fallback) {
    byId('generate').focus();
    run(fallback.original, fallback.reference, true);
  }
});
