export const IMAGE_MODEL = 'gpt-image-2.6-sunburst';
export const AIMQ_BASE = 'https://api.aimq.top/v1';
const connector = location.origin === 'http://127.0.0.1:8787' ? '' : 'http://127.0.0.1:8787';
const sizes = {
  '1k': '1024x1024 1536x1024 1024x1536 1280x960 960x1280 1280x1024 1024x1280 1536x864 864x1536 1680x720 720x1680',
  '2k': '1920x1920 2352x1568 1568x2352 2240x1680 1680x2240 2160x1728 1728x2160 2560x1440 1440x2560 2688x1152 1152x2688',
  '4k': '2880x2880 3504x2336 2336x3504 3264x2448 2448x3264 3200x2560 2560x3200 3840x2160 2160x3840 3696x1584 1584x3696',
};
const ratios = '1:1 3:2 2:3 4:3 3:4 5:4 4:5 16:9 9:16 21:9 9:21'.split(' ');
const qualities = ['low', 'medium', 'high', 'auto'];

async function request(route, key, body, timeout, imageBase) {
  let response;
  let result;
  try {
    const json = !(body instanceof FormData);
    const headers = { Authorization: `Bearer ${key}` };
    if (imageBase) headers['X-Image-API-Base'] = imageBase;
    if (json) headers['Content-Type'] = 'application/json';
    response = await fetch(`${connector}/api/${route}`, {
      method: 'POST', headers, body: json ? JSON.stringify(body) : body,
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(timeout),
    });
    result = await response.json();
  } catch {
    throw new Error('没有收到连接器的完整响应。请确认连接器已启动；若浏览器拦截了本机连接，请使用启动后显示的本机网址。');
  }
  if (!response.ok || result?.error) {
    const messages = {
      400: '服务没有接受这次请求，请检查地址、模型、描述或参考图。',
      401: '服务没有接受这把 API Key，请检查密钥。',
      402: '服务余额或额度不足。',
      403: '连接被拒绝，请检查密钥权限或使用连接器的本机网址。',
      404: '接口或模型不存在，请检查设置。',
      413: '请求太大，请换一张更小的参考图。',
      429: '请求太频繁或额度不足，请检查服务用量。',
      504: '服务没有在规定时间内完成响应。',
    };
    const message = result?.blocked ? '服务的内容审核没有通过，请修改描述或参考图。' : messages[response.status];
    throw new Error(message ?? `服务未能完成请求（HTTP ${response.status}）。`);
  }
  return result;
}

function httpsAddress(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('请填写不含账号、查询参数或片段的 HTTPS API 地址。');
  }
  return url;
}

export function optimizerEndpoint(value) {
  const base = httpsAddress(value).href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return `${base}/chat/completions`;
}

export function imageApiBase(value) {
  const url = httpsAddress(value);
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path ? path.replace(/\/(?:models|images(?:\/(?:generations|edits))?)$/, '') : '/v1'}`;
}

export async function listImageModels({ base, key }) {
  const result = await request('images/models', key, {}, 20000, base);
  const models = result?.data ?? result?.models ?? result;
  if (!Array.isArray(models)) throw new Error('服务未返回可识别的模型列表；可以直接填写模型 ID。');
  return [...new Set(models.map(item => typeof item === 'string' ? item : item?.id)
    .filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))];
}

function validSize(value) {
  const match = /^(\d{3,4})\s*[x×]\s*(\d{3,4})$/i.exec(String(value).trim());
  if (!match) return undefined;
  const [width, height] = match.slice(1).map(Number);
  if ([width, height].every(side => side >= 256 && side <= 3840 && side % 16 === 0) && width * height <= 3840 * 2160) {
    return `${width}x${height}`;
  }
}

export function originalPlan(original, proposal = {}) {
  const explicitSize = /(?<!\d)\d{3,4}\s*[x×]\s*\d{3,4}(?!\d)/i.exec(original)?.[0];
  const explicitTier = /\b([124]k)\b/i.exec(original)?.[1].toLowerCase();
  const explicitRatio = /(?<!\d)(1:1|3:2|2:3|4:3|3:4|5:4|4:5|16:9|9:16|21:9|9:21)(?!\d)/.exec(original)?.[1];
  const ratio = explicitRatio ?? proposal.ratio;
  const explicitCount = /(?:出|生成|给我)\s*([1-4一二两三四])\s*张|([1-4一二两三四])\s*张(?:图|图片)/.exec(original);
  const count = explicitCount?.[1] ?? explicitCount?.[2];
  const approvedCounts = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4 };
  return {
    prompt: proposal.prompt?.trim() ?? original,
    dimensions: explicitSize?.replace(/[×\s]/g, character => character === '×' ? 'x' : '').toLowerCase(),
    tier: explicitTier,
    ratio,
    n: count ? approvedCounts[count] ?? Number(count) : undefined,
    quality: proposal.quality,
  };
}

export async function optimize(config, original, hasReference) {
  const result = await request('optimize', config.key, {
    endpoint: config.endpoint,
    model: config.model,
    messages: [
      { role: 'system', content: `你是图像生成助手。根据用户描述返回一个 JSON 对象，且不添加说明，字段为 prompt、ratio、quality。prompt 是润色后的生图提示词，必须保留用户明确的要求，图片里要出现的文字必须逐字保留；不要擅自加字。ratio 从 ${ratios.join('、')} 选择，优先遵循用户明确指定的比例或横竖方向。quality 从 low、medium、high、auto 选择，默认 auto，按用途选择。${hasReference ? '这是参考图编辑任务：你看不到图片，不要编造图中内容；明确应保留哪些部分。' : '这是文生图任务。'}` },
      { role: 'user', content: original },
    ],
  }, 65000);
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('优化服务没有返回可用的文字。');
  let proposal;
  try {
    proposal = JSON.parse(content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
  } catch {
    throw new Error('优化服务没有返回可读的设置，请尝试其他模型或用原文生成。');
  }
  if (typeof proposal?.prompt !== 'string' || !proposal.prompt.trim() || proposal.prompt.length > 12000) {
    throw new Error('优化服务返回的提示词格式无法使用。');
  }
  if (!ratios.includes(proposal.ratio) || !qualities.includes(proposal.quality)) {
    throw new Error('优化服务没有返回可用的画幅或质量设置。');
  }
  return originalPlan(original, proposal);
}

function modelProfile({ base, model, profile }) {
  if (profile !== 'auto') return profile;
  if (/^gpt-image-2(?:[.-]|$)/i.test(model)) return 'flexible';
  if (/^(?:gpt-image-1(?:[.-]|$)|chatgpt-image-latest$)/i.test(model)) return 'gpt';
  if (/^dall-e-[23]$/i.test(model)) return model.toLowerCase();
  return base === AIMQ_BASE && model === IMAGE_MODEL ? 'flexible' : 'minimal';
}

export function imageFields(config, plan) {
  const profile = modelProfile(config);
  const dimensions = plan.dimensions?.split('x').map(Number);
  const [width, height] = dimensions ?? (plan.ratio ?? '1:1').split(':').map(Number);
  const ratio = width / height;
  const direction = ratio > 1.15 ? 'landscape' : ratio < 0.87 ? 'portrait' : 'square';
  const fields = { model: config.model, prompt: plan.prompt };
  if (plan.n) fields.n = plan.n;
  if (profile === 'flexible') {
    const tier = plan.tier ?? '1k';
    const preset = sizes[tier].split(' ');
    fields.size = validSize(plan.dimensions) ?? preset[ratios.indexOf(plan.ratio)] ?? preset[0];
  } else if (profile === 'gpt' || profile === 'dall-e-3') {
    const long = profile === 'gpt' ? '1536' : '1792';
    fields.size = { square: '1024x1024', landscape: `${long}x1024`, portrait: `1024x${long}` }[direction];
  } else if (profile === 'dall-e-2') {
    fields.size = ['256x256', '512x512', '1024x1024'].includes(plan.dimensions) ? plan.dimensions : '1024x1024';
  } else {
    const preferences = [plan.dimensions ?? plan.ratio, plan.tier?.toUpperCase()].filter(Boolean);
    if (preferences.length) fields.prompt += `\n画幅或分辨率参考：${preferences.join('，')}。`;
  }
  if (['flexible', 'gpt'].includes(profile) && plan.quality) fields.quality = plan.quality;
  if (profile === 'dall-e-3') {
    fields.n = 1;
    if (plan.quality) fields.quality = plan.quality === 'high' ? 'hd' : 'standard';
  }
  if (config.responseFormat) fields.response_format = config.responseFormat;
  return fields;
}

function asDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取参考图，请重新选择文件。'));
    reader.readAsDataURL(file);
  });
}

export async function generate(config, fields, reference) {
  const { key, base, editFormat } = config;
  if (!reference) return request('images/generate', key, fields, 550000, base);
  if (editFormat === 'json') {
    const images = [{ image_url: await asDataUrl(reference) }];
    return request('images/edit', key, { ...fields, images }, 550000, base);
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  const useArrayField = base !== AIMQ_BASE && ['gpt', 'flexible'].includes(modelProfile(config));
  const imageField = editFormat === 'auto' ? (useArrayField ? 'image[]' : 'image') : editFormat;
  form.append(imageField, reference);
  return request('images/edit', key, form, 550000, base);
}

export function imageBlob(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return new Blob([bytes], { type: 'image/png' });
  if (head.startsWith('\xff\xd8\xff')) return new Blob([bytes], { type: 'image/jpeg' });
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return new Blob([bytes], { type: 'image/webp' });
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return new Blob([bytes], { type: 'image/gif' });
  throw new Error('图片格式无法读取。');
}
