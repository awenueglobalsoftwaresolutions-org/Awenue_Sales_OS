import { useAuth } from '../../contexts/AuthContext'
// Small helper so the communication components read permissions the same way as the rest of the app.
export const useCan = () => useAuth().can
