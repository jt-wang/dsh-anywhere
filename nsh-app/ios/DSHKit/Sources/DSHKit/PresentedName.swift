import Foundation

/// One ordinary filename in a fresh share directory, never a path supplied by the computer.
public func presentedName(_ input: String) -> String {
    let basename = input.components(separatedBy: CharacterSet(charactersIn: "/\\")).last ?? ""
    var result = ""
    for c in basename where !c.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) {
        if result.utf8.count + String(c).utf8.count > 180 { break }
        result.append(c)
    }
    return result.trimmingCharacters(in: CharacterSet(charactersIn: ". ")).isEmpty ? "file" : result
}
