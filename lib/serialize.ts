import type {
  UserDoc,
  ProjectDoc,
  RequisitionDoc,
  ReportDoc,
  SurveyDoc,
  ExpenseDoc,
  LedgerDoc,
  PaymentDoc,
  WeeklyReportDoc,
  MonthlyReportDoc,
  CaseDoc,
  CaseFollowupDoc,
  CaseClosureDoc,
  NotificationDoc,
  CampDoc,
  MeetingDoc,
  MeetingRecordDoc,
  SupportRecordDoc,
  VisitRecordDoc,
  ChildrenActivityDoc,
  LifeSkillReportDoc,
} from "./models";
import { SETTLEMENT_BY_CODE } from "./questionnaire/settlements";
import { moduleDef, stageLabel, subcategoryLabel } from "./cases/modules";
import { effectiveWorkflow, WORKFLOW_LABEL } from "./cases/workflow";
import { SEGMENT_BY_KEY } from "./cases/segments";

/** Public-safe user shape (no password hash). */
export function publicUser(u: UserDoc) {
  return {
    id: String(u._id),
    role: u.role,
    name: u.name,
    email: u.email,
    phone: u.phone ?? null,
    avatarUrl: u.avatarUrl ?? null,
    mobiliserCode: u.mobiliserCode ?? null,
    projectId: u.projectId ? String(u.projectId) : null,
    communities: u.communities ?? [],
    active: u.active,
    createdAt: u.createdAt,
  };
}
export type PublicUser = ReturnType<typeof publicUser>;

export function publicProject(p: ProjectDoc) {
  const balance = (p.totalFunds || 0) - (p.spentFunds || 0);
  return {
    id: String(p._id),
    name: p.name,
    code: p.code ?? null,
    funder: p.funder ?? null,
    description: p.description ?? null,
    currency: p.currency,
    totalFunds: p.totalFunds || 0,
    spentFunds: p.spentFunds || 0,
    balance,
    startDate: p.startDate ?? null,
    endDate: p.endDate ?? null,
    active: p.active,
    createdAt: p.createdAt,
  };
}

export function publicRequisition(
  r: RequisitionDoc,
  extra?: { mobiliserName?: string; projectName?: string }
) {
  return {
    id: String(r._id),
    projectId: String(r.projectId),
    projectName: extra?.projectName ?? null,
    mobiliserId: String(r.mobiliserId),
    mobiliserName: extra?.mobiliserName ?? null,
    kind: r.kind ?? "reimbursement",
    category: r.category,
    amount: r.amount,
    currency: r.currency,
    purpose: r.purpose,
    description: r.description ?? null,
    receipts: r.receipts ?? [],
    status: r.status,
    reviewNote: r.reviewNote ?? null,
    reviewedAt: r.reviewedAt ?? null,
    paidAt: r.paidAt ?? null,
    paymentRef: r.paymentRef ?? null,
    createdAt: r.createdAt,
  };
}

export function publicExpense(
  e: ExpenseDoc,
  extra?: { projectName?: string }
) {
  return {
    id: String(e._id),
    projectId: String(e.projectId),
    projectName: extra?.projectName ?? null,
    category: e.category,
    amount: e.amount,
    currency: e.currency,
    description: e.description ?? null,
    paidTo: e.paidTo ?? null,
    date: e.date,
    receipts: e.receipts ?? [],
    createdByName: e.createdByName ?? null,
    createdAt: e.createdAt,
  };
}

export function publicPayment(
  p: PaymentDoc,
  extra?: { projectName?: string }
) {
  return {
    id: String(p._id),
    projectId: String(p.projectId),
    projectName: extra?.projectName ?? null,
    mobiliserId: String(p.mobiliserId),
    mobiliserName: p.mobiliserName ?? null,
    type: p.type,
    amount: p.amount,
    currency: p.currency,
    period: p.period ?? null,
    note: p.note ?? null,
    status: p.status,
    paidAt: p.paidAt ?? null,
    paymentRef: p.paymentRef ?? null,
    createdAt: p.createdAt,
  };
}

export function publicLedgerEntry(l: LedgerDoc) {
  return {
    id: String(l._id),
    projectId: String(l.projectId),
    type: l.type,
    amount: l.amount,
    balanceAfter: l.balanceAfter,
    refType: l.refType ?? null,
    note: l.note ?? null,
    createdAt: l.createdAt,
  };
}

export function publicWeeklyReport(
  w: WeeklyReportDoc,
  extra?: { pmName?: string }
) {
  return {
    id: String(w._id),
    reportId: w.reportId,
    programmeManagerId: String(w.programmeManagerId),
    pmName: extra?.pmName ?? w.pmName ?? null,
    weekStart: w.weekStart,
    weekEnd: w.weekEnd,
    status: w.status,
    dashboard: w.dashboard ?? null,
    settlements: w.settlements ?? [],
    data: w.data ?? {},
    certification: w.certification ?? {},
    directorComments: w.directorComments ?? null,
    directorActionPoints: w.directorActionPoints ?? [],
    reviewedAt: w.reviewedAt ?? null,
    submittedAt: w.submittedAt ?? null,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

export function publicMonthlyReport(
  m: MonthlyReportDoc,
  extra?: { pmName?: string }
) {
  return {
    id: String(m._id),
    reportId: m.reportId,
    programmeManagerId: String(m.programmeManagerId),
    /** Legacy documents carry no authorRole — they are all PM reports. */
    authorRole: m.authorRole ?? "programme_manager",
    pmName: extra?.pmName ?? m.pmName ?? null,
    monthStart: m.monthStart,
    monthEnd: m.monthEnd,
    status: m.status,
    dashboard: m.dashboard ?? null,
    settlements: m.settlements ?? [],
    data: m.data ?? {},
    certification: m.certification ?? {},
    directorComments: m.directorComments ?? null,
    directorActionPoints: m.directorActionPoints ?? [],
    reviewedAt: m.reviewedAt ?? null,
    submittedAt: m.submittedAt ?? null,
    late: m.late ?? false,
    deadlineAt: m.deadlineAt ?? null,
    createdAt: m.createdAt,
    /** ISO string — sent back as expectedUpdatedAt by office edits and month changes. */
    updatedAt: new Date(m.updatedAt ?? m.createdAt ?? 0).toISOString(),
    /** Last office correction (MIS / Director) — staff names only. */
    lastEditedAt: m.lastEditedAt ?? null,
    lastEditedByName: m.lastEditedBy?.name ?? null,
    lastEditedByRole: m.lastEditedBy?.role ?? null,
    editCount: m.editCount ?? 0,
    /** Office corrections, oldest first. `fields` are answer keys, never values. */
    history: (m.history ?? []).map((h) => ({
      at: h.at,
      by: h.by,
      role: h.role,
      action: h.action,
      note: h.note,
      ...(h.fields ? { fields: h.fields } : {}),
    })),
  };
}

export function publicReport(
  r: ReportDoc,
  extra?: { mobiliserName?: string }
) {
  return {
    id: String(r._id),
    projectId: r.projectId ? String(r.projectId) : null,
    mobiliserId: String(r.mobiliserId),
    mobiliserName: extra?.mobiliserName ?? null,
    period: r.period,
    periodDate: r.periodDate,
    metrics: r.metrics ?? {},
    data: r.data ?? {},
    notes: r.notes ?? null,
    createdAt: r.createdAt,
  };
}

export function publicCase(
  c: CaseDoc,
  extra?: { mobiliserName?: string; assignedCmName?: string }
) {
  const settlement = SETTLEMENT_BY_CODE[c.settlementCode];
  const def = moduleDef(c.module);
  return {
    id: String(c._id),
    caseId: c.caseId,
    module: c.module,
    moduleTitle: def?.title ?? c.module,
    subcategory: c.subcategory,
    subcategoryLabel: subcategoryLabel(c.module, c.subcategory),
    title: c.title,
    subjectName: c.subjectName ?? null,
    priority: c.priority,
    stage: c.stage,
    stageLabel: stageLabel(c.module, c.stage),
    closed: c.closed,
    householdId: c.householdId,
    surveyId: String(c.surveyId),
    settlementCode: c.settlementCode,
    settlementLabel: settlement?.label ?? c.settlementCode,
    mobiliserName: extra?.mobiliserName ?? null,
    assignedCmId: String(c.assignedCmId ?? c.mobiliserId ?? "") || null,
    assignedCmName: extra?.assignedCmName ?? extra?.mobiliserName ?? null,
    workflowStatus: effectiveWorkflow(c),
    workflowLabel: WORKFLOW_LABEL[effectiveWorkflow(c)],
    segment: c.segment ?? null,
    segmentLabel: c.segment ? SEGMENT_BY_KEY[c.segment]?.label ?? null : null,
    followupCount: c.followupCount ?? 0,
    lastFollowupAt: c.lastFollowupAt ?? null,
    closureRequestId: c.closureRequestId ? String(c.closureRequestId) : null,
    assignee: c.assignee ?? null,
    dueDate: c.dueDate ?? null,
    source: c.source,
    meta: c.meta ?? {},
    fields: c.fields ?? {},
    history: (c.history ?? []).map((h) => ({
      at: h.at,
      stage: h.stage ?? null,
      stageLabel: h.stage ? stageLabel(c.module, h.stage) : null,
      note: h.note ?? null,
      by: h.by ?? null,
    })),
    closedAt: c.closedAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}
export type PublicCase = ReturnType<typeof publicCase>;

export function publicFollowup(f: CaseFollowupDoc) {
  return {
    id: String(f._id),
    caseId: String(f.caseId),
    caseCode: f.caseCode,
    cmName: f.cmName,
    followupDate: f.followupDate,
    observations: f.observations,
    actionsTaken: f.actionsTaken,
    remarks: f.remarks ?? null,
    attachments: f.attachments ?? [],
    status: f.status,
    submittedAt: f.submittedAt ?? null,
    createdAt: f.createdAt,
  };
}

export function publicClosure(c: CaseClosureDoc) {
  return {
    id: String(c._id),
    caseCode: c.caseCode,
    requestedByName: c.requestedByName,
    requestedAt: c.requestedAt,
    note: c.note ?? null,
    status: c.status,
    policy: c.policy,
    decisions: c.decisions.map((d) => ({
      userId: String(d.userId),
      name: d.name,
      role: d.role,
      decision: d.decision,
      reason: d.reason ?? null,
      at: d.at,
    })),
    resolvedAt: c.resolvedAt ?? null,
  };
}

export function publicNotification(n: NotificationDoc) {
  return {
    id: String(n._id),
    category: n.category,
    title: n.title,
    body: n.body,
    relatedType: n.relatedType ?? null,
    relatedId: n.relatedId ?? null,
    read: !!n.readAt,
    readAt: n.readAt ?? null,
    createdAt: n.createdAt,
  };
}

export function publicCamp(c: CampDoc, extra?: { cmNames?: Record<string, string> }) {
  return {
    id: String(c._id),
    campCode: c.campCode,
    name: c.name,
    typeKey: c.typeKey,
    typeLabel: c.typeLabel,
    description: c.description ?? null,
    date: c.date,
    startTime: c.startTime ?? null,
    endTime: c.endTime ?? null,
    venue: c.venue,
    settlementCode: c.settlementCode ?? null,
    settlementLabel: c.settlementCode
      ? SETTLEMENT_BY_CODE[c.settlementCode]?.label ?? c.settlementCode
      : null,
    programme: c.programme ?? null,
    responsibleName: c.responsibleName ?? null,
    assignedCms: (c.assignedCmIds || []).map((id) => ({
      id: String(id),
      name: extra?.cmNames?.[String(id)] ?? "CM",
    })),
    instructions: c.instructions ?? null,
    status: c.status,
    calendar: {
      status: c.calendar?.status ?? "pending",
      htmlLink: c.calendar?.htmlLink ?? null,
      lastError: c.calendar?.lastError ?? null,
      attempts: c.calendar?.attempts ?? 0,
      syncedAt: c.calendar?.syncedAt ?? null,
    },
    history: c.history ?? [],
    createdByName: c.createdByName,
    createdByRole: c.createdByRole,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function publicSupportRecord(r: SupportRecordDoc) {
  return {
    id: String(r._id),
    supportDate: r.supportDate,
    settlementCode: r.settlementCode,
    communityName: r.communityName,
    referral: r.referral,
    referralLabel: r.referralLabel,
    beneficiaryName: r.beneficiaryName,
    phone: r.phone ?? null,
    supportTypes: r.supportTypes,
    supportTypeLabels: r.supportTypeLabels,
    details: r.details ?? {},
    photoFiles: r.photoFiles ?? [],
    photoLinks: r.photoLinks ?? [],
    status: r.status,
    remarks: r.remarks ?? null,
    caseId: r.caseId ? String(r.caseId) : null,
    caseCode: r.caseCode ?? null,
    householdId: r.householdId ?? null,
    linkStatus: r.linkStatus,
    suggestions: r.suggestions ?? [],
    verification: r.verification,
    cmName: r.cmName ?? null,
    cmInferred: r.cmInferred ?? false,
    source: r.source,
    submittedAt: r.submittedAt,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}

export function publicMeetingRecord(r: MeetingRecordDoc) {
  return {
    id: String(r._id),
    meetingDate: r.meetingDate,
    settlementCode: r.settlementCode ?? null,
    communityName: r.communityName,
    typeKey: r.typeKey,
    typeLabel: r.typeLabel,
    kind: r.kind ?? "meeting",
    topic: r.topic,
    attendanceFiles: r.attendanceFiles ?? [],
    attendanceLinks: r.attendanceLinks ?? [],
    totalParticipants: r.totalParticipants ?? null,
    stakeholderType: r.stakeholderType ?? null,
    stakeholderTypeLabel: r.stakeholderTypeLabel ?? null,
    stakeholderName: r.stakeholderName ?? null,
    participantNotes: r.participantNotes ?? null,
    photoFiles: r.photoFiles ?? [],
    photoLinks: r.photoLinks ?? [],
    remarks: r.remarks ?? null,
    cmName: r.cmName ?? null,
    cmInferred: r.cmInferred ?? false,
    source: r.source,
    submittedAt: r.submittedAt,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}

export function publicVisitRecord(r: VisitRecordDoc) {
  return {
    id: String(r._id),
    visitDate: r.visitDate,
    settlementCode: r.settlementCode ?? null,
    communityName: r.communityName,
    tolaAsTyped: r.tolaAsTyped ?? null,
    visitedType: r.visitedType,
    stakeholderNames: r.stakeholderNames ?? null,
    discussion: r.discussion,
    photoFiles: r.photoFiles ?? [],
    photoLinks: r.photoLinks ?? [],
    remarks: r.remarks ?? null,
    schoolName: r.schoolName ?? null,
    principalName: r.principalName ?? null,
    principalPhone: r.principalPhone ?? null,
    ashaName: r.ashaName ?? null,
    ashaPhone: r.ashaPhone ?? null,
    anmName: r.anmName ?? null,
    anmPhone: r.anmPhone ?? null,
    facilityName: r.facilityName ?? null,
    doctorName: r.doctorName ?? null,
    doctorPhone: r.doctorPhone ?? null,
    cmName: r.cmName ?? null,
    source: r.source,
    submittedAt: r.submittedAt,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}

export function publicChildrenActivity(r: ChildrenActivityDoc) {
  return {
    id: String(r._id),
    activityDate: r.activityDate,
    settlementCode: r.settlementCode,
    communityName: r.communityName,
    childName: r.childName ?? null,
    childAge: r.childAge ?? null,
    parentName: r.parentName ?? null,
    phone: r.phone ?? null,
    photoFiles: r.photoFiles ?? [],
    photoLinks: r.photoLinks ?? [],
    attendanceFiles: r.attendanceFiles ?? [],
    attendanceLinks: r.attendanceLinks ?? [],
    remarks: r.remarks ?? null,
    cmId: String(r.cmId),
    cmName: r.cmName,
    source: r.source,
    submittedAt: r.submittedAt,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}

export function publicLifeSkillReport(r: LifeSkillReportDoc) {
  return {
    id: String(r._id),
    reportDate: r.reportDate,
    settlementCode: r.settlementCode,
    communityName: r.communityName,
    trainerName: r.trainerName,
    participants: r.participants,
    objectives: r.objectives,
    challenges: r.challenges ?? null,
    attendanceFiles: r.attendanceFiles ?? [],
    attendanceLinks: r.attendanceLinks ?? [],
    photoFiles: r.photoFiles ?? [],
    photoLinks: r.photoLinks ?? [],
    cmId: String(r.cmId),
    cmName: r.cmName,
    source: r.source,
    submittedAt: r.submittedAt,
    history: r.history ?? [],
    updatedAt: r.updatedAt,
  };
}

export function publicMeeting(m: MeetingDoc, extra?: { cmNames?: Record<string, string> }) {
  return {
    id: String(m._id),
    meetingCode: m.meetingCode,
    title: m.title,
    typeKey: m.typeKey,
    typeLabel: m.typeLabel,
    description: m.description ?? null,
    date: m.date,
    startTime: m.startTime ?? null,
    endTime: m.endTime ?? null,
    location: m.location,
    settlementCode: m.settlementCode ?? null,
    settlementLabel: m.settlementCode
      ? SETTLEMENT_BY_CODE[m.settlementCode]?.label ?? m.settlementCode
      : null,
    agenda: m.agenda ?? null,
    expectedParticipants: m.expectedParticipants ?? null,
    notes: m.notes ?? null,
    organiser: { id: String(m.organiserCmId), name: m.organiserName },
    taggedCms: (m.taggedCmIds || []).map((id) => ({
      id: String(id),
      name: extra?.cmNames?.[String(id)] ?? "CM",
    })),
    status: m.status,
    history: m.history ?? [],
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

export function publicSurvey(
  s: SurveyDoc,
  extra?: { mobiliserName?: string; settlementLabel?: string }
) {
  const settlement = SETTLEMENT_BY_CODE[s.settlementCode];
  const d = s.data || {};
  return {
    id: String(s._id),
    householdId: s.householdId,
    settlementCode: s.settlementCode,
    // Prefer the live community name; fall back to the seed list, then the code.
    settlementLabel: extra?.settlementLabel ?? settlement?.label ?? s.settlementCode,
    mobiliserId: String(s.mobiliserId),
    mobiliserCode: s.mobiliserCode ?? null,
    mobiliserName: extra?.mobiliserName ?? null,
    headName: (d.head_name as string) ?? null,
    totalMembers: (d.hh_total_members as number) ?? null,
    status: s.status,
    sync: {
      status: s.sync?.status ?? "pending",
      frappeId: s.sync?.frappeId ?? null,
      attempts: s.sync?.attempts ?? 0,
      error: s.sync?.error ?? null,
      syncedAt: s.sync?.syncedAt ?? null,
    },
    createdAt: s.createdAt,
    submittedAt: s.submittedAt ?? null,
  };
}
