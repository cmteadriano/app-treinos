// Conexão com o Supabase (sincroniza séries, cargas e treinos entre aparelhos).
// Onde achar: painel do Supabase → Project Settings → API (ou "Connect").
//   supabaseUrl     → "Project URL", ex.: https://abcd1234.supabase.co
//   supabaseAnonKey → chave pública: "anon" (legacy) ou "publishable" (sb_publishable_...)
// NUNCA coloque aqui a chave "service_role" / "secret".
// Com os dois campos vazios, o app funciona só no aparelho (como antes).
window.TREINO_CONFIG = {
  supabaseUrl: 'https://ppqnbpymuzzeahkqldps.supabase.co',
  supabaseAnonKey: 'sb_publishable_2eggm1h_WK1BB6RG2rdYhQ_ZRwuip6k',
  academia: 'casa',
};
