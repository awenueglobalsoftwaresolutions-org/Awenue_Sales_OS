import { supabase } from '../lib/supabase'
import { clean, mustAffect } from '../lib/query'
import { apiPost } from './api'

const ok = ({ error }) => { if (error) throw error }
const rows = async (q) => { const { data, error } = await q; if (error) throw error; return data }

// ---- own profile ----
export const PROFILE_FIELDS = ['full_name', 'phone', 'job_title', 'department', 'bio', 'timezone']
export const updateOwnProfile = (id, values) => mustAffect(supabase.from('profiles').update(clean(values)).eq('id', id))
export const updateWorkspaceName = (id, name) => mustAffect(supabase.from('workspaces').update(clean({ name })).eq('id', id))

const AVATAR_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
export async function uploadAvatar(file, userId) {
  if (!AVATAR_TYPES[file.type]) throw new Error('Use a PNG, JPEG or WebP picture.')
  if (file.size > 2 * 1048576) throw new Error('Pictures can be at most 2 MB.')
  const bucket = supabase.storage.from('avatars')
  const path = `${userId}/${Date.now()}.${AVATAR_TYPES[file.type]}`
  const up = await bucket.upload(path, file, { contentType: file.type, cacheControl: '31536000' })
  if (up.error) throw up.error
  const url = bucket.getPublicUrl(path).data.publicUrl
  await mustAffect(supabase.from('profiles').update({ avatar_url: url }).eq('id', userId))
  const { data: old } = await bucket.list(userId)                       // tidy up earlier pictures (best effort)
  const stale = (old || []).map((o) => `${userId}/${o.name}`).filter((n) => n !== path)
  if (stale.length) await bucket.remove(stale)
}
export const removeAvatar = (userId) => mustAffect(supabase.from('profiles').update({ avatar_url: null }).eq('id', userId))

// ---- services ----
export const listAllServices = () => rows(supabase.from('services').select('*').order('sort_order').order('name'))
export const addService = (name, sortOrder, profile) =>
  supabase.from('services').insert({ ...clean({ name }), sort_order: sortOrder, workspace_id: profile.workspace_id }).then(ok)
export const updateService = (id, patch) => mustAffect(supabase.from('services').update(patch).eq('id', id))
export const setServiceActive = (id, is_active) => mustAffect(supabase.from('services').update({ is_active }).eq('id', id))

// ---- centralized service catalogue ----
export const listCatalogueServices = (includePrivate = false) => includePrivate
  ? rows(supabase.from('services').select('*').order('kind').order('name'))
  : rows(supabase.from('service_catalogue_public').select('*').order('kind').order('name'))
export const saveCatalogueService = (values, id, workspaceId, userId) => {
  const row = { ...clean(values), updated_by: userId, updated_at: new Date().toISOString() }
  return id
    ? mustAffect(supabase.from('services').update(row).eq('id', id))
    : supabase.from('services').insert({ ...row, workspace_id: workspaceId }).then(ok)
}
export const deleteCatalogueService = async (id, userId) => {
  const { error } = await supabase.from('services').delete().eq('id', id)
  if (!error) return { deleted: true }
  if (error.code === '23503') {
    await mustAffect(supabase.from('services').update({ is_active: false, updated_by: userId, updated_at: new Date().toISOString() }).eq('id', id))
    return { deactivated: true }
  }
  throw error
}
export const listServiceProviders = (includePrivate = false) => includePrivate
  ? rows(supabase.from('service_providers').select('*').order('name'))
  : rows(supabase.from('service_provider_catalogue').select('*').order('name'))
export const saveServiceProvider = (values, id, workspaceId) => id
  ? mustAffect(supabase.from('service_providers').update(clean(Object.fromEntries(['name', 'website', 'notes', 'is_active'].map((k) => [k, values[k]])))).eq('id', id))
  : supabase.from('service_providers').insert({ ...clean(Object.fromEntries(['name', 'website', 'notes', 'is_active'].map((k) => [k, values[k]]))), workspace_id: workspaceId }).then(ok)
export const listServicePlans = (includePrivate = false) => includePrivate
  ? rows(supabase.from('service_plans').select('*, provider:service_providers(id,name), service:services(id,name,short_description,kind)').order('created_at', { ascending: false }))
  : rows(supabase.from('service_plan_catalogue').select('*').order('service_name').order('plan_name'))
export const saveServicePlan = (values, id, workspaceId, userId) => {
  const { mark_verified_today, ...fields } = values
  const keys = ['service_id', 'provider_id', 'plan_name', 'pricing_page_url', 'pricing_model', 'currency', 'procurement_cost', 'selling_price', 'one_time_setup_charge', 'recurring_charge', 'billing_cycle', 'usage_notes', 'tax_rate', 'source_url', 'verification_status', 'verified_by', 'last_verified_at', 'internal_notes', 'is_active']
  const row = { ...clean(Object.fromEntries(keys.map((k) => [k, fields[k]]))) }
  if (mark_verified_today) Object.assign(row, { verification_status: 'verified', verified_by: userId, last_verified_at: new Date().toISOString() })
  return id
    ? mustAffect(supabase.from('service_plans').update(row).eq('id', id))
    : supabase.from('service_plans').insert({ ...row, workspace_id: workspaceId }).then(ok)
}
export const listServicePriceHistory = () => rows(supabase.from('service_price_history').select('*, service:services(name), plan:service_plans(plan_name), actor:profiles!service_price_history_changed_by_fkey(full_name)').order('changed_at', { ascending: false }).limit(200))

// ---- users ----
export const listUsers = async () => {
  const res = await supabase.from('profiles').select('id,full_name,email,role,is_active,created_at,avatar_url,job_title,department,phone,manager_id,is_permanent,allowed_modules,allowed_services,record_scope,export_allowed').order('created_at')
  if (res.error) {
    if (res.error.message?.includes('allowed_modules') || res.error.code === '42703' || res.error.message?.includes('does not exist')) {
      const fallback = await supabase.from('profiles').select('id,full_name,email,role,is_active,created_at,avatar_url,job_title,department,phone,manager_id,is_permanent').order('created_at')
      if (fallback.error) throw fallback.error
      return (fallback.data || []).map((u) => ({
        ...u,
        allowed_modules: null,
        record_scope: 'all',
        export_allowed: true,
      }))
    }
    throw res.error
  }
  return res.data
}
export const updateUser = (id, patch) => mustAffect(supabase.from('profiles').update(patch).eq('id', id))
export const createUser = (payload) => apiPost('/users/create', payload)
export const removeUser = (userId) => apiPost('/users/remove', { userId })

// ---- PBAC: User-level permission overrides ----
export const listUserPermissions = async (userId) => {
  const { data, error } = await supabase.from('user_permissions').select('permission,effect,created_at').eq('user_id', userId)
  if (error) {
    console.warn('user_permissions table not yet created or not accessible on remote database:', error.message)
    return []
  }
  return data || []
}

export async function saveUserPermissions(userId, overrides = [], grantedBy = null) {
  try {
    await supabase.from('user_permissions').delete().eq('user_id', userId).then(ok)
    if (overrides.length > 0) {
      const payload = overrides.map(({ permission, effect }) => ({
        user_id: userId,
        permission,
        effect,
        granted_by: grantedBy || undefined,
      }))
      await supabase.from('user_permissions').insert(payload).then(ok)
    }
  } catch (err) {
    if (err?.message?.includes('user_permissions') || err?.message?.includes('does not exist')) {
      console.warn('user_permissions table not yet created in Supabase SQL editor:', err.message)
      return
    }
    throw err
  }
}

// ---- ABAC: User access control policy ----
export async function updateUserAccessControl(userId, { role, manager_id, record_scope, allowed_modules, export_allowed, allowed_services }) {
  const patch = clean({
    role,
    manager_id: manager_id || null,
    record_scope: record_scope || 'all',
    allowed_modules: allowed_modules && allowed_modules.length > 0 ? allowed_modules : null,
    export_allowed: export_allowed !== false,
    allowed_services: allowed_services && allowed_services.length > 0 ? allowed_services : null,
  })
  try {
    return await updateUser(userId, patch)
  } catch (err) {
    if (err?.message?.includes('allowed_modules') || err?.message?.includes('does not exist')) {
      // If columns not yet created in remote database, fall back to updating standard fields
      return await updateUser(userId, clean({ role, manager_id: manager_id || null }))
    }
    throw err
  }
}

// ---- roles & permissions ----
export const listRoles = () => rows(supabase.from('roles').select('*').order('created_at'))
export const listPermissions = () => rows(supabase.from('permissions').select('key,module,action').order('module').order('action'))
export const listRolePermissions = async (roleId) => (await rows(supabase.from('role_permissions').select('permission').eq('role_id', roleId))).map((r) => r.permission)

export async function saveRolePermissions(roleId, add, remove) {
  if (remove.length) await supabase.from('role_permissions').delete().eq('role_id', roleId).in('permission', remove).then(ok)
  if (add.length) await supabase.from('role_permissions').insert(add.map((permission) => ({ role_id: roleId, permission }))).then(ok)
}
const slug = (s) => { const k = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40); return /^[a-z]/.test(k) ? k : `r_${k}` }
export async function createRole({ name, description, category, is_active = true }, profile) {
  const { data, error } = await supabase
    .from('roles')
    .insert({
      workspace_id: profile.workspace_id,
      key: slug(name),
      name: name.trim(),
      description: (description || '').trim(),
      category: category?.trim() || null,
      is_active,
      created_by: profile.id,
    })
    .select()
    .single()
  if (error) throw error
  return data
}
export const updateRole = (id, patch) =>
  mustAffect(supabase.from('roles').update(clean({ ...patch, updated_at: new Date().toISOString() })).eq('id', id))
export const deleteRole = (id) => mustAffect(supabase.from('roles').delete().eq('id', id))

export async function reassignAndDeleteRole(roleId, targetRoleKey = null) {
  const { data, error } = await supabase.rpc('reassign_and_delete_role', {
    p_role_id: roleId,
    p_target_role_key: targetRoleKey || null,
  })
  if (error) throw error
  return data
}

export async function duplicateRole(sourceRoleId, newName, description = null) {
  const { data, error } = await supabase.rpc('duplicate_role', {
    p_source_role_id: sourceRoleId,
    p_new_name: newName,
    p_description: description || null,
  })
  if (error) throw error
  return data
}

export async function assignUsersToRole(roleKey, userIds) {
  const { data, error } = await supabase.rpc('assign_users_to_role', {
    p_role_key: roleKey,
    p_user_ids: userIds,
  })
  if (error) throw error
  return data
}

export async function listRbacAuditLogs() {
  const { data, error } = await supabase
    .from('rbac_audit_logs')
    .select('*, actor:profiles!rbac_audit_logs_actor_id_fkey(id,full_name,email)')
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) return []
  return data || []
}
