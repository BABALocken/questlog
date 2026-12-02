# Questlog (Web)

Die Web-Version von Questlog: Aufgaben mit Prioritäten, Wochenplan, Fokus-Modus, XP und Streak.
Läuft im Browser und auf dem Handy unter https://babalocken.github.io/questlog/ und synchronisiert über Supabase mit der Chrome-Extension.

Die Daten liegen in Supabase und sind durch Row Level Security geschützt: Ohne Login sieht man keine Aufgaben.

## iPhone-Widget

Unter https://babalocken.github.io/questlog/widget.html gibt es ein Home- und Sperrbildschirm-Widget für die kostenlose App Scriptable.
Der Code liegt in `widget/questlog-widget.js`. Das Widget meldet sich mit eigenem Login an und liest nur, es ändert keine Aufgaben.
