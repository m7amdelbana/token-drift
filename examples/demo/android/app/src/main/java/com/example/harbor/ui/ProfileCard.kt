package com.example.harbor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.harbor.R

@Composable
fun ProfileCard(name: String) {
    Column(
        modifier = Modifier
            .background(colorResource(R.color.bg_secondary), RoundedCornerShape(8.dp))
            .padding(16.dp)
    ) {
        Text(text = name, fontSize = 20.sp, color = colorResource(R.color.text_primary))
    }
}
