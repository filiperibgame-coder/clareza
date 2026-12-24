# Especificação de Segurança — Clareza (Firestore)

## 1. Invariantes de Dados

1. Nenhum áudio binário ou base64 é armazenado no Firestore; apenas perfis, parâmetros DSP, presets personalizados e metadados leves de histórico.
2. Todo documento em `/users/{userId}` e suas subcoleções (`settings`, `presets`, `history`) pertence exclusivamente ao usuário autenticado com `request.auth.uid == userId`.
3. Todas as operações de escrita exigem `request.auth != null && request.auth.token.email_verified == true`.
4. Toda escrita em subcoleções exige que o documento pai `/users/{userId}` já exista (`exists(...)`).
5. Campos de identidade (`uid`, `ownerId`) e criação (`createdAt`) são imutáveis após a criação.
6. Carimbos de tempo (`createdAt`, `updatedAt`) devem coincidir exatamente com `request.time`.
7. Chaves de atualização são restritas via `diff().affectedKeys().hasOnly(...)` e validadas pelo helper `isValid[Entity]`.
8. Consultas `list` nunca delegam filtragem ao cliente; avaliam explicitamente `resource.data.ownerId == request.auth.uid`.
9. Campos de texto possuem limites rígidos `.size() <= MAX` idênticos a `firebase-blueprint.json`.
10. O documento `/users/{userId}/settings/{settingId}` aceita apenas `settingId == 'studio'`.
11. Entradas de histórico (`history`) são somente criação e exclusão (sem `update`).

## 2. "Dirty Dozen" Payloads (devem retornar `PERMISSION_DENIED`)

1. **Identity Spoofing em `/users/alice`**: Alice tenta criar com `{ uid: "bob", ... }`.
2. **Shadow Field em `/users/alice`**: Alice tenta adicionar `{ isAdmin: true }` ou `{ role: "admin" }`.
3. **Email não verificado**: Usuário com `email_verified: false` tenta gravar preset.
4. **Leitura cruzada de PII**: Bob tenta `get /users/alice`.
5. **Orphaned Write em preset**: Alice tenta criar `/users/alice/presets/p1` antes de existir `/users/alice`.
6. **ID Poisoning**: Alice tenta criar `/users/alice/presets/${"a".repeat(200)}`.
7. **Name Overflow em preset**: Alice tenta salvar `name` com 100 caracteres (máx. 32).
8. **Value Poisoning em `params`**: Alice tenta enviar `lowGain: 999` ou `lowGain: "alto"`.
9. **Ghost Key em `params`**: Alice adiciona `params.extraField = true`.
10. **Timestamp Spoofing**: Alice cria histórico com `createdAt` no passado (`2020-01-01`).
11. **Mutação de histórico**: Alice tenta `update` em `/users/alice/history/h1`.
12. **Listagem sem escopo**: Bob tenta `list /users/alice/presets` ou sem filtro `ownerId`.
