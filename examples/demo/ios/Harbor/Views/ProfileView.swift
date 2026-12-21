import SwiftUI

struct ProfileView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Profile")
                .font(.custom("Inter-SemiBold", size: 20))
                .foregroundColor(Palette.textPrimary)
            Text("Member since 2021")
                .font(.system(size: 15))
                .foregroundColor(Color(hex: "#6E6E70"))
            Button("Edit profile") {}
                .padding(Spacing.md)
                .background(Color(hex: "#0A84FF"))
                .cornerRadius(10)
        }
        .padding(Spacing.lg)
        .background(Color("BgPrimary"))
    }
}
