use serde::Deserialize;

/// Permintaan ke penyedia LLM. Hanya skema (nama/tipe) & teks yang dikirim, tanpa data.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    pub provider: String,       // "claude" | "openai" | "gemini" | "custom"
    pub model: String,
    #[serde(default)]
    pub base_url: Option<String>, // untuk custom (OpenAI-compatible, mis. Ollama)
    pub system: String,
    pub prompt: String,
}

fn ai_err(v: &serde_json::Value) -> String {
    let msg = v["error"]["message"]
        .as_str()
        .or_else(|| v["error"].as_str())
        .or_else(|| v["message"].as_str())
        .unwrap_or("");
    if msg.is_empty() {
        format!("AI error: {v}")
    } else {
        format!("AI error: {msg}")
    }
}

/// Kirim request, baca respons sebagai teks lalu parse JSON. Bila bukan JSON,
/// tampilkan cuplikan isi mentahnya (mis. halaman blokir proxy) agar mudah didiagnosis.
async fn send_json(rb: reqwest::RequestBuilder) -> Result<serde_json::Value, String> {
    let resp = rb.send().await.map_err(|e| format!("Connection failed: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read response: {e}"))?;
    // Sebagian gateway OpenAI-compatible menambahkan data setelah objek JSON (atau BOM).
    // Ambil objek JSON PERTAMA dan abaikan sisanya agar tahan terhadap trailing data.
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    let mut iter = serde_json::Deserializer::from_str(trimmed).into_iter::<serde_json::Value>();
    match iter.next() {
        Some(Ok(v)) => {
            if status.is_success() {
                Ok(v)
            } else {
                Err(ai_err(&v))
            }
        }
        _ => {
            let snippet: String = trimmed.chars().take(300).collect();
            Err(format!("Non-JSON response (HTTP {}): {}", status.as_u16(), snippet))
        }
    }
}

/// Panggil LLM sesuai provider; kembalikan teks jawaban. API key dari keyring (bukan dari frontend).
pub async fn ai_complete(req: AiRequest, api_key: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    match req.provider.as_str() {
        "claude" => {
            let body = serde_json::json!({
                "model": req.model,
                "max_tokens": 1500,
                "system": req.system,
                "messages": [{ "role": "user", "content": req.prompt }],
            });
            let v = send_json(
                client
                    .post("https://api.anthropic.com/v1/messages")
                    .header("x-api-key", api_key)
                    .header("anthropic-version", "2023-06-01")
                    .header("content-type", "application/json")
                    .json(&body),
            )
            .await?;
            Ok(v["content"][0]["text"].as_str().unwrap_or("").to_string())
        }
        "gemini" => {
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
                req.model, api_key
            );
            let body = serde_json::json!({
                "system_instruction": { "parts": [{ "text": req.system }] },
                "contents": [{ "parts": [{ "text": req.prompt }] }],
            });
            let v = send_json(client.post(&url).header("content-type", "application/json").json(&body)).await?;
            Ok(v["candidates"][0]["content"]["parts"][0]["text"]
                .as_str()
                .unwrap_or("")
                .to_string())
        }
        // "openai" dan "custom" -> format OpenAI chat/completions
        _ => {
            let base = req
                .base_url
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "https://api.openai.com/v1".into());
            let url = format!("{}/chat/completions", base.trim_end_matches('/'));
            let body = serde_json::json!({
                "model": req.model,
                "messages": [
                    { "role": "system", "content": req.system },
                    { "role": "user", "content": req.prompt }
                ],
            });
            let v = send_json(
                client
                    .post(&url)
                    .header("authorization", format!("Bearer {}", api_key))
                    .header("content-type", "application/json")
                    .json(&body),
            )
            .await?;
            Ok(v["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or("")
                .to_string())
        }
    }
}
