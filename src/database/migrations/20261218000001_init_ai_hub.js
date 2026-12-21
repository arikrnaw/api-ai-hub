/**
 * Migrasi awal terpadu untuk `api-ai-hub`:
 * - ai_apps          : Registry project/aplikasi yang terhubung (money-tracking, saas, pos, dll.)
 * - ai_providers     : Konfigurasi provider LLM terpusat (Gemini, OpenAI, Groq, DeepSeek, Custom)
 * - waha_instances   : Daftar instance WAHA (1 atau banyak container/nomor WA)
 * - wa_routing_rules : Aturan routing pesan WA masuk (by group / phone / prefix / all) -> app webhook
 * - ai_usage_logs    : Log pemakaian AI, token, latency, & fallback per project
 * - wa_message_logs  : Log pengiriman & routing webhook WhatsApp
 */
exports.up = async (knex) => {
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pgcrypto')

  await knex.schema.createTable('ai_apps', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    t.string('code', 60).notNullable().unique()
    t.string('name', 120).notNullable()
    t.text('description').nullable()
    t.string('api_key_hash', 128).notNullable().unique()
    t.string('api_key_prefix', 32).notNullable()
    t.text('webhook_url').nullable()
    t.text('webhook_secret_enc').nullable()
    t.jsonb('allowed_providers').nullable() // null = semua provider aktif
    t.integer('rate_limit_rpm').notNullable().defaultTo(120)
    t.boolean('is_active').notNullable().defaultTo(true)
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('ai_providers', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    t.string('code', 40).notNullable().unique() // gemini | openai | groq | deepseek | custom
    t.string('name', 100).notNullable()
    t.string('driver', 32).notNullable().defaultTo('openai_compat') // gemini | openai_compat
    t.text('base_url').nullable()
    t.text('api_key_enc').nullable()
    t.string('default_model', 120).notNullable()
    t.string('vision_model', 120).nullable()
    t.string('audio_model', 120).nullable()
    t.integer('priority').notNullable().defaultTo(10) // lebih kecil = prioritas lebih tinggi
    t.boolean('is_enabled').notNullable().defaultTo(true)
    t.boolean('supports_vision').notNullable().defaultTo(false)
    t.boolean('supports_audio').notNullable().defaultTo(false)
    t.boolean('supports_tools').notNullable().defaultTo(true)
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    t.index(['is_enabled', 'priority'], 'idx_ai_providers_enabled_priority')
  })

  await knex.schema.createTable('waha_instances', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    t.string('code', 60).notNullable().unique() // cth: main, public, cs
    t.string('name', 120).notNullable()
    t.text('base_url').notNullable()
    t.text('api_key_enc').nullable()
    t.string('default_session', 64).notNullable().defaultTo('default')
    t.string('webhook_secret', 128).nullable()
    t.boolean('is_active').notNullable().defaultTo(true)
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('wa_routing_rules', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    t.string('name', 120).notNullable()
    t.uuid('waha_instance_id').notNullable()
      .references('id').inTable('waha_instances')
      .onDelete('CASCADE')
    t.uuid('app_id').notNullable()
      .references('id').inTable('ai_apps')
      .onDelete('CASCADE')
    t.string('match_type', 24).notNullable().defaultTo('all') // all | group | phone | prefix
    t.string('match_value', 160).nullable()
    t.boolean('strip_prefix').notNullable().defaultTo(true)
    t.boolean('auto_transcribe_vn').notNullable().defaultTo(false)
    t.integer('priority').notNullable().defaultTo(10)
    t.boolean('is_active').notNullable().defaultTo(true)
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    t.index(['waha_instance_id', 'is_active', 'priority'], 'idx_wa_routing_instance_prio')
  })

  await knex.schema.createTable('ai_usage_logs', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    t.uuid('app_id').nullable()
      .references('id').inTable('ai_apps')
      .onDelete('SET NULL')
    t.string('app_code', 60).notNullable().defaultTo('system')
    t.string('operation', 32).notNullable() // chat | json | transcribe
    t.string('provider_code', 40).nullable()
    t.string('model', 120).nullable()
    t.string('key_source', 16).notNullable().defaultTo('hub') // hub | byok | env
    t.string('status', 16).notNullable().defaultTo('success') // success | failed
    t.integer('prompt_tokens').nullable()
    t.integer('completion_tokens').nullable()
    t.integer('total_tokens').nullable()
    t.integer('latency_ms').notNullable().defaultTo(0)
    t.boolean('fallback_used').notNullable().defaultTo(false)
    t.text('error_message').nullable()
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    t.index(['created_at'], 'idx_ai_usage_logs_created')
    t.index(['app_code', 'created_at'], 'idx_ai_usage_logs_app_created')
    t.index(['provider_code', 'created_at'], 'idx_ai_usage_logs_provider_created')
  })

  await knex.schema.createTable('wa_message_logs', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    t.string('waha_instance_code', 60).notNullable()
    t.string('app_code', 60).nullable()
    t.string('direction', 8).notNullable() // in | out
    t.string('chat_id', 160).notNullable()
    t.string('sender_phone', 64).nullable()
    t.string('external_message_id', 160).nullable()
    t.boolean('has_media').notNullable().defaultTo(false)
    t.string('media_type', 40).nullable()
    t.text('body_preview').nullable()
    t.string('status', 20).notNullable().defaultTo('sent') // routed | sent | ignored | failed
    t.text('error_message').nullable()
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())

    t.index(['created_at'], 'idx_wa_message_logs_created')
    t.index(['waha_instance_code', 'created_at'], 'idx_wa_message_logs_instance')
  })

  // Seed 4 preset provider standar (nonaktif sampai API key diisi via UI SaaS atau env)
  await knex('ai_providers').insert([
    {
      code: 'gemini',
      name: 'Google Gemini',
      driver: 'gemini',
      base_url: 'https://generativelanguage.googleapis.com/v1beta',
      default_model: 'gemini-3.5-flash-lite',
      vision_model: 'gemini-3.5-flash-lite',
      audio_model: 'gemini-3.5-flash-lite',
      priority: 1,
      is_enabled: true,
      supports_vision: true,
      supports_audio: true,
      supports_tools: true,
    },
    {
      code: 'openai',
      name: 'OpenAI',
      driver: 'openai_compat',
      base_url: 'https://api.openai.com/v1',
      default_model: 'gpt-4o-mini',
      vision_model: 'gpt-4o-mini',
      audio_model: 'whisper-1',
      priority: 2,
      is_enabled: true,
      supports_vision: true,
      supports_audio: true,
      supports_tools: true,
    },
    {
      code: 'groq',
      name: 'Groq (Ultra-Fast)',
      driver: 'openai_compat',
      base_url: 'https://api.groq.com/openai/v1',
      default_model: 'llama-3.3-70b-versatile',
      vision_model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      audio_model: 'whisper-large-v3-turbo',
      priority: 3,
      is_enabled: false,
      supports_vision: true,
      supports_audio: true,
      supports_tools: true,
    },
    {
      code: 'deepseek',
      name: 'DeepSeek',
      driver: 'openai_compat',
      base_url: 'https://api.deepseek.com/v1',
      default_model: 'deepseek-chat',
      vision_model: null,
      audio_model: null,
      priority: 4,
      is_enabled: false,
      supports_vision: false,
      supports_audio: false,
      supports_tools: true,
    },
  ])
}

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('wa_message_logs')
  await knex.schema.dropTableIfExists('ai_usage_logs')
  await knex.schema.dropTableIfExists('wa_routing_rules')
  await knex.schema.dropTableIfExists('waha_instances')
  await knex.schema.dropTableIfExists('ai_providers')
  await knex.schema.dropTableIfExists('ai_apps')
}
