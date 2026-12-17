import { useCallback, useEffect, useState } from 'react'
import { getConsignments } from '../../data/storage'

// A reseller and every piece it has been given, for the reports (Inventory report, Product sheet).
// pct starts at the reseller's commission and can be changed on screen.
export function useResellerItems(resellerId) {
  const [reseller, setReseller] = useState(null)
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [pct, setPct] = useState(0)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const data = await getConsignments(resellerId)
      const r = data.resellers.find((x) => String(x.id) === String(resellerId)) || data.resellers[0]
      setOrders(data.items)
      setReseller(r || null)
      setPct(r?.commissionPct ?? 0)
    } catch (err) { setError(err.message) }
    finally { setLoading(false) }
  }, [resellerId])

  useEffect(() => { load() }, [load])
  return { reseller, orders, loading, error, pct, setPct, load }
}
