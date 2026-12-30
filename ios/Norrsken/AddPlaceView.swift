import MapKit
import SwiftUI

/// Search for a place by name; MapKit's completer does the autocomplete.
struct AddPlaceView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var search = PlaceSearch()
    @State private var saving = false

    var body: some View {
        NavigationStack {
            List(search.results, id: \.self) { completion in
                Button {
                    Task { await save(completion) }
                } label: {
                    VStack(alignment: .leading) {
                        Text(completion.title).foregroundStyle(.primary)
                        if !completion.subtitle.isEmpty { Text(completion.subtitle).font(.footnote).foregroundStyle(.secondary) }
                    }
                }
                .disabled(saving)
            }
            .searchable(text: $search.query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Sök plats")
            .navigationTitle("Lägg till plats")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Avbryt") { dismiss() } } }
        }
    }

    private func save(_ completion: MKLocalSearchCompletion) async {
        saving = true
        defer { saving = false }
        guard let item = try? await MKLocalSearch(request: .init(completion: completion)).start().mapItems.first else { return }
        await AppModel.shared.add(name: completion.title, coordinate: item.location.coordinate)
        dismiss()
    }
}

@Observable
final class PlaceSearch: NSObject, MKLocalSearchCompleterDelegate {
    var results: [MKLocalSearchCompletion] = []
    var query = "" { didSet { completer.queryFragment = query } }

    @ObservationIgnored private let completer = MKLocalSearchCompleter()

    override init() {
        super.init()
        completer.delegate = self
        completer.resultTypes = [.address, .pointOfInterest]
    }

    func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        results = completer.results
    }
}
