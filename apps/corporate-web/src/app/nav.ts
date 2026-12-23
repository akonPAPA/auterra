import { BadgeCheck, BookOpen, Bot, Building2, ClipboardList, FileText, Gauge, LayoutDashboard, PlugZap, ScrollText, Settings, ShieldCheck, Workflow, type LucideIcon } from "lucide-react"

import type { Capability } from "@/lib/roles"

export type NavItem = { to: string; label: string; icon: LucideIcon; capability?: Capability; keywords: string }

export const NAV_SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: "Работа",
    items: [
      { to: "/", label: "Дашборд", icon: LayoutDashboard, keywords: "обзор главная kpi виджеты" },
      { to: "/tasks", label: "Задачи", icon: ClipboardList, keywords: "поручения kanban канбан" },
      { to: "/crm", label: "CRM", icon: Building2, keywords: "лиды клиенты сделки воронка продажи" },
      { to: "/agents", label: "Агенты", icon: Bot, keywords: "чаты ai сотрудники" },
      { to: "/approvals", label: "Согласования", icon: BadgeCheck, capability: "approvals", keywords: "одобрение риск a2 a3" },
      { to: "/documents", label: "Документы", icon: FileText, keywords: "файлы архив" },
      { to: "/memory", label: "Память", icon: BookOpen, keywords: "obsidian заметки сотрудники команда память agent" },
    ],
  },
  {
    title: "Автоматизация",
    items: [
      { to: "/automation", label: "Центр автоматизации", icon: Gauge, capability: "automation.read", keywords: "n8n воркфлоу запуски" },
      { to: "/studio", label: "AUTERRA Studio", icon: Workflow, capability: "studio", keywords: "n8n редактор конструктор" },
      { to: "/integrations", label: "Интеграции", icon: PlugZap, keywords: "1с kaspi ozon whatsapp" },
    ],
  },
  {
    title: "Управление",
    items: [
      { to: "/roles", label: "Роли и полномочия", icon: ShieldCheck, capability: "roles.read", keywords: "доступ права пользователи" },
      { to: "/audit", label: "Журнал аудита", icon: ScrollText, capability: "audit.read", keywords: "аудит события" },
      { to: "/settings", label: "Настройки", icon: Settings, keywords: "профиль интерфейс тема" },
    ],
  },
]
