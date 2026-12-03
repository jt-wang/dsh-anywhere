import XCTest
import DSHKit

final class PresentedNameTests: XCTestCase {
    func testOnlyOneBoundedNameInExportDirectory() {
        XCTAssertEqual(presentedName("../outside\\春.png"), "春.png")
        XCTAssertEqual(presentedName("/.."), "file")
        XCTAssertLessThanOrEqual(presentedName(String(repeating: "春", count: 181)).utf8.count, 180)
    }
}
