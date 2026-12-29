/**
 * Optional multimodal Gemini API helper.
 * Runs strictly client-side only when the user configures their own Gemini API key.
 * Sends a short audio clip + current camera snapshot to interpret:
 *   1. Whether the baby is calm, babbling, fussing, or crying
 *   2. Most likely non-medical cry reason(s) based on sound + visual clues
 *   3. What the baby is saying or babbling (words or phonetic sounds + likely meaning)
 */

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.split(',')[1] || '';
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read media blob'));
    reader.readAsDataURL(blob);
  });
}

function normalizeMimeType(mime, fallback) {
  if (!mime) return fallback;
  return mime.split(';')[0].trim() || fallback;
}

export async function analyzeBabyWithGemini({
  apiKey,
  model = 'gemini-2.5-flash',
  audioBlob,
  imageBlob,
  recentSpeech = '',
}) {
  if (!apiKey) {
    throw new Error('Add a Gemini API key in Settings to use AI analysis.');
  }

  const parts = [
    {
      text: [
        'You are a warm, calm, supportive baby-care assistant helping a parent understand their baby.',
        'Analyze the attached short audio clip and camera snapshot from a baby monitor.',
        recentSpeech
          ? `Recent browser speech transcript heard around this moment: "${recentSpeech}".`
          : '',
        'Return ONLY valid JSON matching this exact schema (no markdown fences):',
        '{',
        '  "state": "calm" | "babbling" | "fussing" | "crying",',
        '  "likelyReason": "Short label like Hungry, Sleepy / Overtired, Tummy / Gas, Diaper / Uncomfortable, Wants Cuddles, or Calm & Happy",',
        '  "confidence": 0-100,',
        '  "runnerUpReason": "Second possibility or empty string if calm",',
        '  "runnerUpConfidence": 0-100,',
        '  "explanation": "1-2 warm sentences explaining the acoustic and visual clues you noticed.",',
        '  "whatBabySaid": "Exact words or phonetic babble heard (e.g. \'ma-ma / happy cooing\') and what he may be trying to communicate, or \'No speech or babbling heard\'.",',
        '  "gentleNextSteps": ["Step 1", "Step 2", "Step 3"]',
        '}',
        'Important: Never diagnose medical conditions. Keep suggestions gentle, practical, and non-alarming.',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];

  if (audioBlob && audioBlob.size > 0) {
    const audioBase64 = await blobToBase64(audioBlob);
    parts.push({
      inline_data: {
        mime_type: normalizeMimeType(audioBlob.type, 'audio/webm'),
        data: audioBase64,
      },
    });
  }

  if (imageBlob && imageBlob.size > 0) {
    const imageBase64 = await blobToBase64(imageBlob);
    parts.push({
      inline_data: {
        mime_type: normalizeMimeType(imageBlob.type, 'image/jpeg'),
        data: imageBase64,
      },
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    let message = `Gemini request failed (HTTP ${response.status})`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        message = errJson.error.message;
      }
    } catch (_) {
      // ignore json parse failure
    }
    throw new Error(message);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (_) {
    throw new Error('Gemini returned an unexpected format. Please try again.');
  }

  return {
    state: parsed.state || 'calm',
    likelyReason: parsed.likelyReason || 'General Check-In',
    confidence: Math.min(100, Math.max(0, Number(parsed.confidence) || 65)),
    runnerUpReason: parsed.runnerUpReason || '',
    runnerUpConfidence: Math.min(100, Math.max(0, Number(parsed.runnerUpConfidence) || 25)),
    explanation: parsed.explanation || 'Analysis complete.',
    whatBabySaid: parsed.whatBabySaid || 'No clear words detected.',
    gentleNextSteps: Array.isArray(parsed.gentleNextSteps) ? parsed.gentleNextSteps.slice(0, 3) : [],
  };
}
