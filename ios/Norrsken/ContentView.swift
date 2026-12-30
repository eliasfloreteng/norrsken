import SwiftUI

enum Theme {
    static let sky = LinearGradient(colors: [Color(red: 0.02, green: 0.03, blue: 0.07), Color(red: 0.03, green: 0.08, blue: 0.12)], startPoint: .top, endPoint: .bottom)
    static let aurora = Color(red: 0.36, green: 0.95, blue: 0.65)
    static let card = Color.white.opacity(0.05)
    static let dim = Color.white.opacity(0.55)
}

enum Fmt {
    static func pct(_ x: Double) -> String { "\(Int((x * 100).rounded())) %" }
    static func kp(_ x: Double?) -> String { x.map { String(format: "%.1f", $0).replacingOccurrences(of: ".", with: ",") } ?? "–" }
    // Fixed patterns: the .dateTime style with amPM: .omitted renders empty on this iOS.
    private static let hourFormat = formatter("HH")
    private static let timeFormat = formatter("HH:mm")
    static func hour(_ d: Date) -> String { hourFormat.string(from: d) }
    static func time(_ d: Date) -> String { timeFormat.string(from: d) }

    private static func formatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "sv_SE")
        f.dateFormat = pattern
        return f
    }
}

struct ContentView: View {
    @State private var model = AppModel.shared
    @State private var adding = false

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.sky.ignoresSafeArea()
                List {
                    if let notice = model.notice {
                        Text(notice).font(.footnote).foregroundStyle(Theme.aurora).listRowBackground(Color.clear)
                    }
                    if let error = model.error {
                        Text(error).font(.footnote).foregroundStyle(.orange).listRowBackground(Color.clear)
                    }
                    if let snapshot = model.snapshot {
                        ForEach(snapshot.storms ?? []) { storm in
                            StormBanner(storm: storm)
                                .listRowBackground(Color.clear)
                                .listRowSeparator(.hidden)
                                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                        }
                        ForEach(snapshot.places) { forecast in
                            PlaceCard(forecast: forecast)
                                .listRowBackground(Color.clear)
                                .listRowSeparator(.hidden)
                                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                                .swipeActions {
                                    if forecast.place.id != nil {
                                        Button("Ta bort", role: .destructive) { Task { await model.delete(forecast) } }
                                    }
                                }
                        }
                        Footer(snapshot: snapshot).listRowBackground(Color.clear).listRowSeparator(.hidden)
                    } else if model.loading {
                        ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .refreshable { await model.refresh(fresh: true) }
            }
            .navigationTitle("Norrsken")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Image(systemName: "plus") }
                }
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Button("Skicka testnotis", systemImage: "bell") { Task { await model.testPush() } }
                        Button("Platsåtkomst", systemImage: "location") { LocationReporter.shared.start() }
                    } label: { Image(systemName: "ellipsis") }
                }
            }
            .sheet(isPresented: $adding) { AddPlaceView() }
        }
        .tint(Theme.aurora)
        .task {
            LocationReporter.shared.start()
            await model.refresh()
        }
    }
}

struct PlaceCard: View {
    let forecast: PlaceForecast

    private var isDarkNow: Bool { forecast.now.dark > 0 }
    private var peakHour: HourScore? { forecast.tonight.hours.first { $0.t == forecast.tonight.peakAt } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        if forecast.place.isCurrent { Image(systemName: "location.fill").font(.caption).foregroundStyle(Theme.aurora) }
                        Text(forecast.place.name).font(.title3.weight(.semibold))
                    }
                    Text(subtitle).font(.footnote).foregroundStyle(Theme.dim)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 0) {
                    Text(Fmt.pct(headline))
                        .font(.system(size: 40, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(color(headline))
                    Text(isDarkNow && forecast.now.score >= forecast.tonight.peak ? "just nu" : "bäst i natt").font(.caption).foregroundStyle(Theme.dim)
                }
            }

            HourStrip(hours: forecast.tonight.hours, peakAt: forecast.tonight.peakAt)

            HStack(spacing: 0) {
                Factor(label: "Aktivitet", value: "Kp \(Fmt.kp(isDarkNow ? forecast.now.kp : peakHour?.kp ?? forecast.tonight.kpMax))", detail: "behövs \(Fmt.kp(forecast.kpNeeded))", good: (isDarkNow ? forecast.now.aurora : peakHour?.aurora ?? 0) >= 0.5)
                Factor(label: "Moln", value: cloudText, detail: isDarkNow ? "nu" : "vid toppen", good: (isDarkNow ? forecast.now.clear : peakHour?.clear ?? 0) >= 0.5)
                Factor(label: "Mörkt", value: darkText, detail: "", good: true)
            }
        }
        .padding(16)
        .background(Theme.card, in: .rect(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(color(headline).opacity(headline >= 0.5 ? 0.6 : 0.08)))
    }

    private var headline: Double { isDarkNow ? max(forecast.now.score, forecast.tonight.peak) : forecast.tonight.peak }

    private var subtitle: String {
        if isDarkNow, forecast.now.score >= 0.5 { return "Syns troligen nu. Titta norrut." }
        guard let at = forecast.tonight.peakAt, forecast.tonight.peak >= 0.05 else { return quietReason }
        return "Bäst runt \(Fmt.time(at))"
    }

    /// Say what is holding it back, since "0 %" alone tells nothing.
    private var quietReason: String {
        let hours = forecast.tonight.hours
        guard !hours.isEmpty else { return "Inget mörker i natt" }
        let avgClear = hours.map(\.clear).reduce(0, +) / Double(hours.count)
        let maxAurora = hours.map(\.aurora).max() ?? 0
        if maxAurora < 0.2 { return "För lite aktivitet för den här breddgraden" }
        if avgClear < 0.3 { return "Molnigt hela natten" }
        return "Liten chans i natt"
    }

    private var cloudText: String {
        let c = isDarkNow ? forecast.now.cloud : peakHour?.cloud
        return c.map { "\($0) %" } ?? "–"
    }

    private var darkText: String {
        guard let from = forecast.tonight.darkFrom, let to = forecast.tonight.darkTo else { return "–" }
        return "\(Fmt.hour(from))–\(Fmt.hour(to.addingTimeInterval(3600)))"
    }

    private func color(_ x: Double) -> Color {
        x >= 0.5 ? Theme.aurora : x >= 0.2 ? Color(red: 0.6, green: 0.85, blue: 0.75) : .white.opacity(0.75)
    }
}

struct Factor: View {
    let label: String
    let value: String
    let detail: String
    let good: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption2).foregroundStyle(Theme.dim).textCase(.uppercase)
            Text(value).font(.subheadline.weight(.medium)).monospacedDigit()
            Text(detail.isEmpty ? " " : detail).font(.caption2).foregroundStyle(Theme.dim)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One bar per dark hour: height is the chance, the faint backdrop is cloud cover.
struct HourStrip: View {
    let hours: [HourScore]
    let peakAt: Date?

    var body: some View {
        if hours.isEmpty {
            EmptyView()
        } else {
            VStack(spacing: 4) {
                HStack(alignment: .bottom, spacing: 3) {
                    ForEach(hours) { h in
                        ZStack(alignment: .bottom) {
                            RoundedRectangle(cornerRadius: 2).fill(.white.opacity(0.04 + 0.10 * Double(h.cloud ?? 0) / 100))
                            RoundedRectangle(cornerRadius: 2)
                                .fill(Theme.aurora.opacity(0.35 + 0.65 * h.score))
                                .frame(height: h.score < 0.01 ? 0 : max(3, 44 * h.score))
                        }
                        .frame(height: 44)
                    }
                }
                HStack(spacing: 3) {
                    ForEach(Array(hours.enumerated()), id: \.element.id) { i, h in
                        Color.clear
                            .frame(maxWidth: .infinity, maxHeight: 12)
                            .overlay(alignment: .leading) {
                                if i % 3 == 0 { Text(Fmt.hour(h.t)).font(.system(size: 10)).foregroundStyle(Theme.dim).fixedSize() }
                            }
                    }
                }
            }
        }
    }
}

struct Footer: View {
    let snapshot: Snapshot

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Kp nu \(Fmt.kp(snapshot.kpNow)) · uppdaterad \(Fmt.time(snapshot.updatedAt))")
            Text("Chans att se norrsken med blotta ögat: aktivitet (NOAA OVATION + Kp) × klar himmel (Open-Meteo) × mörker. Notis vid 50 %.")
        }
        .font(.caption2)
        .foregroundStyle(Theme.dim)
        .padding(.top, 8)
    }
}

/// A big storm predicted for a coming night, shown above the places whatever tonight looks like.
struct StormBanner: View {
    let storm: Storm

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "sparkles")
                .font(.title2)
                .foregroundStyle(Theme.aurora)
            VStack(alignment: .leading, spacing: 4) {
                Text("Storm \(when) · G\(storm.g)").font(.headline)
                Text("Kp \(Fmt.kp(storm.kpMax)) väntas \(Fmt.time(storm.from))–\(Fmt.time(storm.to))")
                    .font(.subheadline).monospacedDigit()
                Text(spots).font(.footnote).foregroundStyle(Theme.dim)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .background(Theme.aurora.opacity(0.10), in: .rect(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(Theme.aurora.opacity(0.5)))
    }

    /// Same wording as the push: "i natt" or "natten mot fredag".
    private var when: String {
        guard let night = Self.nightFormat.date(from: storm.night) else { return storm.night }
        if night <= Date() { return "i natt" }
        return "natten mot " + Self.weekday.string(from: night.addingTimeInterval(86_400))
    }

    private var spots: String {
        storm.places.map { p in p.cloud.map { "\(p.name) (\($0) % moln)" } ?? p.name }.joined(separator: ", ")
    }

    private static let nightFormat: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let weekday: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "sv_SE")
        f.dateFormat = "EEEE"
        return f
    }()
}
