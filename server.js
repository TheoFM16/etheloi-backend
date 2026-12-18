import express from 'express';
import cors from 'cors';
import axios from 'axios';

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// Modelos em ordem de preferência: se o primeiro estiver sobrecarregado, usa o próximo
const MODELOS = ['gemini-3.8-flash', 'gemini-4-hydrogen'];
const TEMPO_LIMITE = 40000; // 40 segundos por tentativa

const esperar = ms => new Promise(r => setTimeout(r, ms));

async function chamarGemini(modelo, parts, raciocinioBaixo) {
  const corpo = { contents: [{ role: 'user', parts }] };
  // Raciocínio baixo = resposta bem mais rápida (o padrão dos modelos novos é alto e demora)
  if (raciocinioBaixo) corpo.generationConfig = { thinkingConfig: { thinkingLevel: 'low' } };
  const resp = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${GEMINI_API_KEY}`,
    corpo,
    { timeout: TEMPO_LIMITE }
  );
  // Junta só as partes de texto da resposta
  const textos = (resp.data?.candidates?.[0]?.content?.parts || []).map(p => p.text).filter(Boolean);
  return textos.join('');
}

async function perguntarIA(parts) {
  let ultimoErro = null;
  for (const modelo of MODELOS) {
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      try {
        try {
          return await chamarGemini(modelo, parts, true);
        } catch (err) {
          // Se o modelo não aceitar a opção de raciocínio (erro 400), tenta sem ela
          if (err.response?.status === 400) return await chamarGemini(modelo, parts, false);
          throw err;
        }
      } catch (err) {
        ultimoErro = err;
        const status = err.response?.status;
        console.error(`Erro no modelo ${modelo} (tentativa ${tentativa}):`, err.response?.data || err.message);
        // Erros de pedido (chave inválida, pedido malformado) não melhoram tentando de novo
        if (status === 400 || status === 401 || status === 403) throw err;
        // 503, 429, 500, 404 ou timeout: tenta de novo e depois troca de modelo
        if (tentativa === 1) await esperar(3000);
      }
    }
  }
  throw ultimoErro;
}

app.post('/api/chat', async (req, res) => {
  try {
    const { message, image } = req.body;
    const lowerMsg = (message || '').toLowerCase();

    // 1. GERADOR DE IMAGENS (Sem Pollinations, rápido e direto)
    const querImagem = (lowerMsg.includes('cria') || lowerMsg.includes('gere') || lowerMsg.includes('desenhe') || lowerMsg.includes('faça')) &&
                       (lowerMsg.includes('foto') || lowerMsg.includes('imagem') || lowerMsg.includes('desenho') || lowerMsg.includes('pato') || lowerMsg.includes('anime'));

    if (querImagem && !image) {
      let promptLimpo = message
        .replace(/(cria|crie|gere|gerar|desenhe|faça|faca|mostre)\s+(uma|um)?\s*(foto|imagem|desenho)?\s*(de|do|da|sobre|pra mim|para mim)?/gi, '')
        .trim();
      if (!promptLimpo) promptLimpo = message;

      // Usando uma API de imagens limpa e sem telas de espera
      const encodedPrompt = encodeURIComponent(promptLimpo);
      const imageUrl = `https://pollinations.ai/p/${encodedPrompt}?width=1024&height=1024&nologo=true`;

      return res.json({
        reply: `Aqui está a tua imagem! 🎨\n\n![Imagem Gerada](${imageUrl})`
      });
    }

    // 2. CHAT DE TEXTO
    let parts = [{ text: `Tu és o Etheloi, uma inteligência artificial avançada criada pelo Theo. Responde sempre em Português de forma direta, útil e amigável. Sê prestativo com programação, Roblox e jogos.\n\nUsuário: ${message}` }];

    if (image) {
      const matches = image.match(/^data:(.+);base64,(.+)$/);
      if (matches && matches.length === 3) {
        parts.push({
          inlineData: {
            mimeType: matches[1],
            data: matches[2]
          }
        });
      }
    }

    const respostaTexto = await perguntarIA(parts);

    if (respostaTexto) {
      return res.json({ reply: respostaTexto });
    } else {
      return res.json({ reply: "Opa mestre, recebi uma resposta vazia. Tenta mandar de novo!" });
    }

  } catch (error) {
    console.error("Erro no servidor:", error.response?.data || error.message);
    return res.json({ reply: "⚠️ Ocorreu uma instabilidade ao falar com o Etheloi. Manda a mensagem de novo!" });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
});
