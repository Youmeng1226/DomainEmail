import { createDb } from "@/lib/db"
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm"
import { NextResponse } from "next/server"
import { emails } from "@/lib/schema"
import { encodeCursor, decodeCursor } from "@/lib/cursor"
import { getUserId } from "@/lib/apiKey"
import { isEmperor } from "@/lib/email-access"



const PAGE_SIZE = 20

export async function GET(request: Request) {
  const userId = await getUserId()

  const { searchParams } = new URL(request.url)
  const cursor = searchParams.get('cursor')
  const domainFilter = (searchParams.get('domain') || '').trim().replace(/^@+/, '').toLowerCase()
  const search = (searchParams.get('search') || '').trim().toLowerCase()
  const address = (searchParams.get('address') || '').trim().toLowerCase()
  const isTemp = searchParams.get('scope') === 'temp'

  if (isTemp && !(await isEmperor(userId))) {
    return NextResponse.json({ error: "权限不足" }, { status: 403 })
  }
  
  const db = createDb()

  try {
    const baseConditions = and(
      isTemp ? isNull(emails.userId) : eq(emails.userId, userId!),
      gt(emails.expiresAt, new Date())
    )

    const totalResult = await db.select({ count: sql<number>`count(*)` })
      .from(emails)
      .where(baseConditions)
    const totalCount = Number(totalResult[0].count)

    const domainExpr = sql<string>`lower(substr(${emails.address}, instr(${emails.address}, '@') + 1))`

    const domainRows = await db.select({ domain: domainExpr, count: sql<number>`count(*)` })
      .from(emails)
      .where(baseConditions)
      .groupBy(domainExpr)
      .orderBy(domainExpr)
    const domains = domainRows.map(r => ({ domain: r.domain, count: Number(r.count) }))

    const filterConditions = [baseConditions]
    if (domainFilter) {
      filterConditions.push(sql`${domainExpr} = ${domainFilter}`)
    }
    if (search) {
      filterConditions.push(sql`instr(lower(${emails.address}), ${search}) > 0`)
    }
    if (address) {
      filterConditions.push(sql`lower(${emails.address}) = ${address}`)
    }
    const filterWhere = and(...filterConditions)

    let filteredTotal = totalCount
    if (domainFilter || search || address) {
      const filteredResult = await db.select({ count: sql<number>`count(*)` })
        .from(emails)
        .where(filterWhere)
      filteredTotal = Number(filteredResult[0].count)
    }

    const conditions = [filterWhere]

    if (cursor) {
      const { timestamp, id } = decodeCursor(cursor)
      conditions.push(
        or(
          lt(emails.createdAt, new Date(timestamp)),
          and(
            eq(emails.createdAt, new Date(timestamp)),
            lt(emails.id, id)
          )
        )
      )
    }

    const results = await db.query.emails.findMany({
      where: and(...conditions),
      orderBy: (emails, { desc }) => [
        desc(emails.createdAt),
        desc(emails.id)
      ],
      limit: PAGE_SIZE + 1
    })
    
    const hasMore = results.length > PAGE_SIZE
    const nextCursor = hasMore 
      ? encodeCursor(
          results[PAGE_SIZE - 1].createdAt.getTime(),
          results[PAGE_SIZE - 1].id
        )
      : null
    const emailList = hasMore ? results.slice(0, PAGE_SIZE) : results

    return NextResponse.json({ 
      emails: emailList,
      nextCursor,
      total: totalCount,
      filteredTotal,
      domains
    })
  } catch (error) {
    console.error('Failed to fetch user emails:', error)
    return NextResponse.json(
      { error: "Failed to fetch emails" },
      { status: 500 }
    )
  }
} 